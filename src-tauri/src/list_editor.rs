use crate::domain::ids::ListId;
use crate::domain::lists::{ListRecord, NewListInput, UpdateListInput};
use crate::error::{CommandError, CommandResult};
use crate::list_builtin_icons::is_builtin_list_icon_id;
use crate::persistence;
use crate::persistence::lists::{
    create_list_with_builtin_icon, duplicate_list_if_current, get_list,
    update_list_with_builtin_icon, ListStoreError,
};
use serde::{Deserialize, Serialize};
use std::fmt::{Display, Formatter};
use std::path::{Component, Path, PathBuf};
use tauri::Manager;

const ICON_DIRECTORY: &str = "list-icons";
const MAX_ICON_BYTES: usize = 1_048_576;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListIconUpload {
    pub filename: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListEditorRequest {
    pub title: String,
    pub color: Option<String>,
    /// Legacy compatibility; new UI sends the explicit icon_selection intent.
    pub icon_upload: Option<ListIconUpload>,
    #[serde(default)]
    pub icon_selection: Option<ListIconSelection>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ListIconSelection {
    Keep,
    Letter,
    Builtin { id: String },
    Upload { filename: String, bytes: Vec<u8> },
}

/// All persisted builtins must be whitelist-owned identifiers, not SVG data.
pub(crate) fn icon_intent(
    request: &ListEditorRequest,
) -> Result<Option<&ListIconSelection>, ListEditorError> {
    if request.icon_selection.is_some() && request.icon_upload.is_some() {
        return Err(ListEditorError::InvalidIconSelection);
    }
    if let Some(ListIconSelection::Builtin { id }) = request.icon_selection.as_ref() {
        if !is_builtin_list_icon_id(id) {
            return Err(ListEditorError::InvalidIconSelection);
        }
    }
    Ok(request.icon_selection.as_ref())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListIconAssetPayload {
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug)]
pub enum ListEditorError {
    OpenDatabase(rusqlite::Error),
    ConfigureDatabase(persistence::PersistenceError),
    Store(ListStoreError),
    Io(std::io::Error),
    InvalidColor,
    EmptyIcon,
    IconTooLarge,
    UnsupportedIconType,
    InvalidSvg,
    InvalidIconSelection,
}

impl Display for ListEditorError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::OpenDatabase(error) => {
                write!(formatter, "failed to open Narro database: {error}")
            }
            Self::ConfigureDatabase(error) => {
                write!(formatter, "failed to configure Narro database: {error}")
            }
            Self::Store(error) => write!(formatter, "list mutation failed: {error}"),
            Self::Io(error) => write!(formatter, "list icon storage failed: {error}"),
            Self::InvalidColor => formatter.write_str("list color must be a six-digit hex color"),
            Self::EmptyIcon => formatter.write_str("imported list icon is empty"),
            Self::IconTooLarge => formatter.write_str("imported list icon exceeds the 1 MiB limit"),
            Self::UnsupportedIconType => {
                formatter.write_str("list icon must be jpg, jpeg, png, or svg")
            }
            Self::InvalidSvg => {
                formatter.write_str("imported SVG is not a safe standalone SVG image")
            }
            Self::InvalidIconSelection => {
                formatter.write_str("list icon selection is invalid or ambiguous")
            }
        }
    }
}

impl std::error::Error for ListEditorError {}

impl From<ListStoreError> for ListEditorError {
    fn from(value: ListStoreError) -> Self {
        Self::Store(value)
    }
}

impl From<std::io::Error> for ListEditorError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value)
    }
}

pub(crate) fn validate_color(color: Option<&str>) -> Result<(), ListEditorError> {
    let Some(color) = color else {
        return Ok(());
    };
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(ListEditorError::InvalidColor);
    }
    Ok(())
}

fn normalized_extension(filename: &str) -> Result<&'static str, ListEditorError> {
    let extension = Path::new(filename)
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .ok_or(ListEditorError::UnsupportedIconType)?;
    match extension.as_str() {
        "jpg" | "jpeg" => Ok("jpg"),
        "png" => Ok("png"),
        "svg" => Ok("svg"),
        _ => Err(ListEditorError::UnsupportedIconType),
    }
}

fn validate_icon_bytes(extension: &str, bytes: &[u8]) -> Result<(), ListEditorError> {
    if bytes.is_empty() {
        return Err(ListEditorError::EmptyIcon);
    }
    if bytes.len() > MAX_ICON_BYTES {
        return Err(ListEditorError::IconTooLarge);
    }

    match extension {
        "png" if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) => Ok(()),
        "jpg" if bytes.starts_with(&[0xff, 0xd8, 0xff]) => Ok(()),
        "svg" => {
            let text = std::str::from_utf8(bytes).map_err(|_| ListEditorError::InvalidSvg)?;
            let lower = text
                .trim_start_matches('\u{feff}')
                .trim_start()
                .to_ascii_lowercase();
            let has_svg_root =
                lower.starts_with("<svg") || (lower.starts_with("<?xml") && lower.contains("<svg"));
            let contains_unsafe_markup = lower.contains("<script")
                || lower.contains("javascript:")
                || lower.contains("<!doctype");
            if !has_svg_root || contains_unsafe_markup {
                return Err(ListEditorError::InvalidSvg);
            }
            Ok(())
        }
        _ => Err(ListEditorError::UnsupportedIconType),
    }
}

fn resolve_owned_icon(app_dir: &Path, relative: &str) -> Option<PathBuf> {
    let path = Path::new(relative);
    let mut components = path.components();
    match (components.next(), components.next(), components.next()) {
        (Some(Component::Normal(directory)), Some(Component::Normal(filename)), None)
            if directory == ICON_DIRECTORY && !filename.is_empty() =>
        {
            Some(app_dir.join(ICON_DIRECTORY).join(filename))
        }
        _ => None,
    }
}

pub(crate) fn write_imported_icon(
    app_dir: &Path,
    upload: &ListIconUpload,
) -> Result<String, ListEditorError> {
    let extension = normalized_extension(&upload.filename)?;
    validate_icon_bytes(extension, &upload.bytes)?;

    let directory = app_dir.join(ICON_DIRECTORY);
    std::fs::create_dir_all(&directory)?;
    let filename = format!("{}.{}", uuid::Uuid::new_v4(), extension);
    let final_path = directory.join(&filename);
    let temporary_path = directory.join(format!(".{filename}.tmp"));

    if let Err(error) = std::fs::write(&temporary_path, &upload.bytes) {
        let _ = std::fs::remove_file(&temporary_path);
        return Err(ListEditorError::Io(error));
    }
    if let Err(error) = std::fs::rename(&temporary_path, &final_path) {
        let _ = std::fs::remove_file(&temporary_path);
        return Err(ListEditorError::Io(error));
    }

    Ok(format!("{ICON_DIRECTORY}/{filename}"))
}

fn duplicate_owned_icon(app_dir: &Path, relative: &str) -> Result<String, ListEditorError> {
    let path = resolve_owned_icon(app_dir, relative).ok_or(ListEditorError::UnsupportedIconType)?;
    let filename = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or(ListEditorError::UnsupportedIconType)?;
    let bytes = std::fs::read(&path)?;
    write_imported_icon(
        app_dir,
        &ListIconUpload {
            filename: filename.to_owned(),
            bytes,
        },
    )
}

pub(crate) fn read_owned_icon(
    app_dir: &Path,
    relative: &str,
) -> Result<ListIconAssetPayload, ListEditorError> {
    let path = resolve_owned_icon(app_dir, relative).ok_or(ListEditorError::UnsupportedIconType)?;
    let filename = path
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or(ListEditorError::UnsupportedIconType)?;
    let extension = normalized_extension(filename)?;
    let bytes = std::fs::read(path)?;
    validate_icon_bytes(extension, &bytes)?;
    let mime_type = match extension {
        "jpg" => "image/jpeg",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        _ => return Err(ListEditorError::UnsupportedIconType),
    };
    Ok(ListIconAssetPayload {
        mime_type: mime_type.to_owned(),
        bytes,
    })
}

pub(crate) fn cleanup_icon(app_dir: &Path, relative: &str) {
    let Some(path) = resolve_owned_icon(app_dir, relative) else {
        eprintln!("Warning: refusing to remove non-owned list icon path: {relative}");
        return;
    };
    match std::fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            eprintln!("Warning: list mutation committed but old icon cleanup failed: {error}")
        }
    }
}

pub(crate) fn open_database(app_dir: &Path) -> Result<rusqlite::Connection, ListEditorError> {
    let connection = rusqlite::Connection::open(app_dir.join("narro.db"))
        .map_err(ListEditorError::OpenDatabase)?;
    persistence::configure_connection(&connection).map_err(ListEditorError::ConfigureDatabase)?;
    Ok(connection)
}

pub fn create(
    app_dir: &Path,
    request: ListEditorRequest,
    now: &str,
) -> Result<ListRecord, ListEditorError> {
    validate_color(request.color.as_deref())?;
    let choice = icon_intent(&request)?;
    if matches!(choice, Some(ListIconSelection::Keep)) {
        return Err(ListEditorError::InvalidIconSelection);
    }
    let icon_id = match choice {
        Some(ListIconSelection::Builtin { id }) => Some(id.clone()),
        _ => None,
    };
    let upload = match choice {
        Some(ListIconSelection::Upload { filename, bytes }) => Some(ListIconUpload {
            filename: filename.clone(),
            bytes: bytes.clone(),
        }),
        _ if choice.is_none() => request.icon_upload.clone(),
        _ => None,
    };
    let mut connection = open_database(app_dir)?;
    let imported = upload
        .as_ref()
        .map(|upload| write_imported_icon(app_dir, upload))
        .transpose()?;
    let result = create_list_with_builtin_icon(
        &mut connection,
        NewListInput {
            title: request.title,
            color: request.color,
            icon_asset: imported.clone(),
        },
        icon_id,
        now,
    );

    match result {
        Ok(created) => Ok(created),
        Err(error) => {
            if let Some(relative) = imported.as_deref() {
                cleanup_icon(app_dir, relative);
            }
            Err(ListEditorError::Store(error))
        }
    }
}

pub fn update(
    app_dir: &Path,
    id: ListId,
    request: ListEditorRequest,
    now: &str,
) -> Result<ListRecord, ListEditorError> {
    validate_color(request.color.as_deref())?;
    let choice = icon_intent(&request)?;
    let mut connection = open_database(app_dir)?;
    let existing = get_list(&connection, id)?;
    let upload = match choice {
        Some(ListIconSelection::Upload { filename, bytes }) => Some(ListIconUpload {
            filename: filename.clone(),
            bytes: bytes.clone(),
        }),
        _ if choice.is_none() => request.icon_upload.clone(),
        _ => None,
    };
    let imported = upload
        .as_ref()
        .map(|upload| write_imported_icon(app_dir, upload))
        .transpose()?;
    let (next_asset, next_icon_id) = match choice {
        Some(ListIconSelection::Letter) => (None, None),
        Some(ListIconSelection::Builtin { id }) => (None, Some(id.clone())),
        Some(ListIconSelection::Upload { .. }) => (imported.clone(), None),
        Some(ListIconSelection::Keep) | None if imported.is_none() => {
            (existing.icon_asset.clone(), existing.icon_id.clone())
        }
        _ => (imported.clone(), None),
    };

    let result = update_list_with_builtin_icon(
        &mut connection,
        id,
        UpdateListInput {
            title: request.title,
            color: request.color,
            icon_asset: next_asset.clone(),
        },
        next_icon_id,
        now,
    );

    match result {
        Ok(updated) => {
            if existing.icon_asset != next_asset {
                if let Some(previous) = existing.icon_asset.as_deref() {
                    cleanup_icon(app_dir, previous);
                }
            }
            Ok(updated)
        }
        Err(error) => {
            if let Some(relative) = imported.as_deref() {
                cleanup_icon(app_dir, relative);
            }
            Err(ListEditorError::Store(error))
        }
    }
}

pub fn duplicate(app_dir: &Path, id: ListId, now: &str) -> Result<ListRecord, ListEditorError> {
    let mut connection = open_database(app_dir)?;
    let existing = get_list(&connection, id)?;
    let duplicated_icon = existing
        .icon_asset
        .as_deref()
        .map(|relative| duplicate_owned_icon(app_dir, relative))
        .transpose()?;

    let result = duplicate_list_if_current(
        &mut connection,
        id,
        duplicated_icon.clone(),
        now,
        Some(&existing),
    );
    match result {
        Ok(duplicated) => Ok(duplicated),
        Err(error) => {
            if let Some(relative) = duplicated_icon.as_deref() {
                cleanup_icon(app_dir, relative);
            }
            Err(ListEditorError::Store(error))
        }
    }
}

pub fn icon_asset(
    app_dir: &Path,
    id: ListId,
) -> Result<Option<ListIconAssetPayload>, ListEditorError> {
    let connection = open_database(app_dir)?;
    let list = match get_list(&connection, id) {
        Ok(list) => list,
        Err(ListStoreError::NotFound(_)) => return crate::folders::icon_asset(app_dir, id),
        Err(error) => return Err(error.into()),
    };
    list.icon_asset
        .as_deref()
        .map(|relative| read_owned_icon(app_dir, relative))
        .transpose()
}

pub(crate) fn command_error(error: ListEditorError) -> CommandError {
    let code = match &error {
        ListEditorError::InvalidColor
        | ListEditorError::EmptyIcon
        | ListEditorError::IconTooLarge
        | ListEditorError::UnsupportedIconType
        | ListEditorError::InvalidSvg
        | ListEditorError::InvalidIconSelection => "LIST_EDITOR_INVALID_INPUT",
        ListEditorError::Store(ListStoreError::NotFound(_)) => "LIST_EDITOR_NOT_FOUND",
        _ => "LIST_EDITOR_FAILED",
    };
    CommandError::new(code, error.to_string())
}

pub(crate) fn app_data_dir(app_handle: &tauri::AppHandle) -> CommandResult<PathBuf> {
    app_handle.path().app_data_dir().map_err(|error| {
        CommandError::new(
            "LIST_EDITOR_FAILED",
            format!("failed to resolve Narro app-data directory: {error}"),
        )
    })
}

#[tauri::command]
pub fn create_list_from_editor(
    app_handle: tauri::AppHandle,
    request: ListEditorRequest,
) -> CommandResult<()> {
    let app_dir = app_data_dir(&app_handle)?;
    let now = chrono::Utc::now().to_rfc3339();
    create(&app_dir, request, &now)
        .map(|_| ())
        .map_err(command_error)
}

#[tauri::command(rename_all = "camelCase")]
pub fn update_list_from_editor(
    app_handle: tauri::AppHandle,
    list_id: String,
    request: ListEditorRequest,
) -> CommandResult<()> {
    let id = ListId::parse_str(&list_id)
        .map_err(|_| CommandError::invalid_argument("listId", "must be a valid UUID"))?;
    let app_dir = app_data_dir(&app_handle)?;
    let now = chrono::Utc::now().to_rfc3339();
    update(&app_dir, id, request, &now)
        .map(|_| ())
        .map_err(command_error)
}

#[tauri::command(rename_all = "camelCase")]
pub fn duplicate_list_from_home(
    app_handle: tauri::AppHandle,
    list_id: String,
) -> CommandResult<()> {
    let id = ListId::parse_str(&list_id)
        .map_err(|_| CommandError::invalid_argument("listId", "must be a valid UUID"))?;
    let app_dir = app_data_dir(&app_handle)?;
    duplicate(&app_dir, id, &chrono::Utc::now().to_rfc3339())
        .map(|_| ())
        .map_err(command_error)
}

#[tauri::command(rename_all = "camelCase")]
pub fn get_list_icon_asset(
    app_handle: tauri::AppHandle,
    list_id: String,
) -> CommandResult<Option<ListIconAssetPayload>> {
    let id = ListId::parse_str(&list_id)
        .map_err(|_| CommandError::invalid_argument("listId", "must be a valid UUID"))?;
    let app_dir = app_data_dir(&app_handle)?;
    icon_asset(&app_dir, id).map_err(command_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::persistence::run_migrations;

    fn test_app_dir() -> PathBuf {
        std::env::temp_dir().join(format!("narro-list-editor-{}", uuid::Uuid::new_v4()))
    }

    fn setup(app_dir: &Path) {
        std::fs::create_dir_all(app_dir).expect("create test app dir");
        let mut connection =
            rusqlite::Connection::open(app_dir.join("narro.db")).expect("open test db");
        run_migrations(&mut connection).expect("run migrations");
    }

    #[test]
    fn create_and_update_are_persistence_first_and_keep_owned_icon_path() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
        let created = create(
            &app_dir,
            ListEditorRequest {
                icon_selection: None,
                title: " Work ".into(),
                color: Some("#48d6c5".into()),
                icon_upload: Some(ListIconUpload {
                    filename: "work.png".into(),
                    bytes: png,
                }),
            },
            "2026-09-08T00:00:00Z",
        )
        .expect("create list");
        assert_eq!(created.title, "Work");
        let icon = created.icon_asset.clone().expect("stored icon path");
        assert!(icon.starts_with("list-icons/"));
        assert!(resolve_owned_icon(&app_dir, &icon)
            .expect("owned path")
            .exists());

        let updated = update(
            &app_dir,
            created.id,
            ListEditorRequest {
                icon_selection: None,
                title: "Deep Work".into(),
                color: Some("#b7d96d".into()),
                icon_upload: None,
            },
            "2026-09-08T00:01:00Z",
        )
        .expect("update list");
        assert_eq!(updated.title, "Deep Work");
        assert_eq!(updated.icon_asset.as_deref(), Some(icon.as_str()));
        std::fs::remove_dir_all(app_dir).expect("remove test app dir");
    }

    #[test]
    fn duplicate_copies_managed_icon_and_icon_asset_reads_validated_bytes() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
        let created = create(
            &app_dir,
            ListEditorRequest {
                icon_selection: None,
                title: "Work".into(),
                color: Some("#48d6c5".into()),
                icon_upload: Some(ListIconUpload {
                    filename: "work.png".into(),
                    bytes: png.clone(),
                }),
            },
            "2026-09-08T00:00:00Z",
        )
        .expect("create list with icon");

        let duplicated =
            duplicate(&app_dir, created.id, "2026-09-08T00:01:00Z").expect("duplicate list");
        let source_icon = created.icon_asset.as_deref().expect("source icon");
        let duplicate_icon = duplicated.icon_asset.as_deref().expect("duplicate icon");
        assert_ne!(
            source_icon, duplicate_icon,
            "duplicate must own a distinct icon file"
        );
        assert!(resolve_owned_icon(&app_dir, source_icon)
            .expect("source path")
            .exists());
        assert!(resolve_owned_icon(&app_dir, duplicate_icon)
            .expect("duplicate path")
            .exists());

        let payload = icon_asset(&app_dir, duplicated.id)
            .expect("read duplicated icon")
            .expect("icon payload");
        assert_eq!(payload.mime_type, "image/png");
        assert_eq!(payload.bytes, png);

        cleanup_icon(&app_dir, source_icon);
        assert!(
            resolve_owned_icon(&app_dir, duplicate_icon)
                .expect("duplicate path")
                .exists(),
            "source icon cleanup must not remove duplicate icon"
        );
        std::fs::remove_dir_all(app_dir).expect("remove test app dir");
    }

    #[test]
    fn create_database_open_failure_does_not_leave_imported_icon() {
        let app_dir = test_app_dir();
        std::fs::create_dir_all(&app_dir).expect("create test app dir");
        std::fs::create_dir_all(app_dir.join("narro.db")).expect("block database file path");

        let error = create(
            &app_dir,
            ListEditorRequest {
                icon_selection: None,
                title: "Work".into(),
                color: Some("#48d6c5".into()),
                icon_upload: Some(ListIconUpload {
                    filename: "work.png".into(),
                    bytes: vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
                }),
            },
            "2026-09-08T00:00:00Z",
        )
        .expect_err("database open must fail");

        assert!(matches!(error, ListEditorError::OpenDatabase(_)));
        assert!(
            !app_dir.join(ICON_DIRECTORY).exists(),
            "failed create must not write an imported icon before the database is available"
        );
        std::fs::remove_dir_all(app_dir).expect("remove test app dir");
    }

    #[test]
    fn rejects_invalid_color_and_spoofed_icon_content_before_database_mutation() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let invalid_color = create(
            &app_dir,
            ListEditorRequest {
                icon_selection: None,
                title: "List".into(),
                color: Some("red".into()),
                icon_upload: None,
            },
            "2026-09-08T00:00:00Z",
        )
        .expect_err("invalid color must fail");
        assert!(matches!(invalid_color, ListEditorError::InvalidColor));

        let spoofed = create(
            &app_dir,
            ListEditorRequest {
                icon_selection: None,
                title: "List".into(),
                color: None,
                icon_upload: Some(ListIconUpload {
                    filename: "fake.png".into(),
                    bytes: b"not a png".to_vec(),
                }),
            },
            "2026-09-08T00:00:00Z",
        )
        .expect_err("spoofed icon must fail");
        assert!(matches!(spoofed, ListEditorError::UnsupportedIconType));
        let connection = rusqlite::Connection::open(app_dir.join("narro.db")).expect("open db");
        assert!(crate::persistence::lists::active_lists(&connection)
            .expect("read lists")
            .is_empty());
        drop(connection);
        std::fs::remove_dir_all(app_dir).expect("remove test app dir");
    }

    #[test]
    fn rejects_scripted_svg() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let error = create(
            &app_dir,
            ListEditorRequest {
                icon_selection: None,
                title: "Unsafe".into(),
                color: None,
                icon_upload: Some(ListIconUpload {
                    filename: "unsafe.svg".into(),
                    bytes: br#"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"#.to_vec(),
                }),
            },
            "2026-09-08T00:00:00Z",
        )
        .expect_err("scripted svg must fail");
        assert!(matches!(error, ListEditorError::InvalidSvg));
        std::fs::remove_dir_all(app_dir).expect("remove test app dir");
    }
    #[test]
    fn emoji_id_roundtrips_and_invalid_edits_leave_it_unchanged() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let request = |id: &str| ListEditorRequest {
            title: "Plans".into(),
            color: Some("#8a78dc".into()),
            icon_selection: Some(ListIconSelection::Builtin { id: id.into() }),
            icon_upload: None,
        };
        let list = create(&app_dir, request("emoji-rocket"), "2026-10-09T11:00:00Z").unwrap();
        assert_eq!(list.icon_id.as_deref(), Some("emoji-rocket"));
        assert!(list.icon_asset.is_none());
        assert!(matches!(
            update(
                &app_dir,
                list.id,
                request("emoji-unknown"),
                "2026-10-09T11:01:00Z"
            ),
            Err(ListEditorError::InvalidIconSelection)
        ));
        let copy = duplicate(&app_dir, list.id, "2026-10-09T11:02:00Z").unwrap();
        assert_eq!(copy.icon_id, list.icon_id);
        std::fs::remove_dir_all(&app_dir).unwrap();
    }

    #[test]
    fn builtin_identity_roundtrips_duplicate_keep_upload_and_clear() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let now = "2026-10-09T11:00:00Z";
        let builtin = create(
            &app_dir,
            ListEditorRequest {
                title: "Work".into(),
                color: Some("#48d6c5".into()),
                icon_upload: None,
                icon_selection: Some(ListIconSelection::Builtin {
                    id: "briefcase".into(),
                }),
            },
            now,
        )
        .expect("create list with whitelisted builtin");
        assert_eq!(builtin.icon_id.as_deref(), Some("briefcase"));
        assert!(builtin.icon_asset.is_none());

        let duplicated = duplicate(&app_dir, builtin.id, "2026-10-09T11:01:00Z")
            .expect("duplicate builtin list");
        assert_eq!(duplicated.icon_id.as_deref(), Some("briefcase"));
        assert!(duplicated.icon_asset.is_none());

        let kept = update(
            &app_dir,
            builtin.id,
            ListEditorRequest {
                title: "Deep Work".into(),
                color: Some("#b7d96d".into()),
                icon_upload: None,
                icon_selection: Some(ListIconSelection::Keep),
            },
            "2026-10-09T11:02:00Z",
        )
        .expect("retain existing builtin");
        assert_eq!(kept.icon_id.as_deref(), Some("briefcase"));

        let png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
        let uploaded = update(
            &app_dir,
            kept.id,
            ListEditorRequest {
                title: "Uploaded".into(),
                color: kept.color.clone(),
                icon_upload: None,
                icon_selection: Some(ListIconSelection::Upload {
                    filename: "work.png".into(),
                    bytes: png,
                }),
            },
            "2026-10-09T11:03:00Z",
        )
        .expect("replace builtin with validated local upload");
        assert_eq!(uploaded.icon_id, None);
        let owned = uploaded.icon_asset.as_deref().expect("owned icon path");
        assert!(resolve_owned_icon(&app_dir, owned)
            .expect("managed file path")
            .exists());

        let cleared = update(
            &app_dir,
            uploaded.id,
            ListEditorRequest {
                title: "No icon".into(),
                color: uploaded.color.clone(),
                icon_upload: None,
                icon_selection: Some(ListIconSelection::Letter),
            },
            "2026-10-09T11:04:00Z",
        )
        .expect("clear imported icon");
        assert_eq!(cleared.icon_asset, None);
        assert_eq!(cleared.icon_id, None);
        assert!(!resolve_owned_icon(&app_dir, owned)
            .expect("managed file path")
            .exists());

        let reopened = rusqlite::Connection::open(app_dir.join("narro.db"))
            .expect("reopen persisted database");
        let restored = get_list(&reopened, duplicated.id).expect("reopen duplicated builtin list");
        assert_eq!(restored.icon_id.as_deref(), Some("briefcase"));
        drop(reopened);
        std::fs::remove_dir_all(app_dir).expect("clean test app");
    }

    #[test]
    fn invalid_builtin_and_ambiguous_upload_are_rejected_without_mutation() {
        let app_dir = test_app_dir();
        setup(&app_dir);
        let invalid = create(
            &app_dir,
            ListEditorRequest {
                title: "Work".into(),
                color: None,
                icon_upload: None,
                icon_selection: Some(ListIconSelection::Builtin {
                    id: "../asset.svg".into(),
                }),
            },
            "2026-10-09T11:00:00Z",
        )
        .expect_err("untrusted ID");
        assert!(matches!(invalid, ListEditorError::InvalidIconSelection));

        let png = ListIconUpload {
            filename: "work.png".into(),
            bytes: vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
        };
        let ambiguous = create(
            &app_dir,
            ListEditorRequest {
                title: "Work".into(),
                color: None,
                icon_upload: Some(png),
                icon_selection: Some(ListIconSelection::Letter),
            },
            "2026-10-09T11:01:00Z",
        )
        .expect_err("conflicting file and letter intents");
        assert!(matches!(ambiguous, ListEditorError::InvalidIconSelection));
        let connection =
            rusqlite::Connection::open(app_dir.join("narro.db")).expect("read preserved database");
        assert!(crate::persistence::lists::active_lists(&connection)
            .expect("list remains absent")
            .is_empty());
        assert!(!app_dir.join(ICON_DIRECTORY).exists());
        drop(connection);
        std::fs::remove_dir_all(app_dir).expect("clean test app");
    }
}
