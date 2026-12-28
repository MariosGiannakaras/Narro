use super::{
    recover_window_top_left, timer_corner_snap_position, validate_work_area, PhysicalPoint,
    PhysicalRect, PhysicalSize,
};
use crate::timer_service::TimerService;
use std::ffi::c_void;
use std::io;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::OnceLock;
use tauri::{Emitter, Manager};

#[path = "move_trace.rs"]
mod move_trace;

const FOCUS_SURFACE_LABEL: &str = "focusSurface";
const OBSERVED_WINDOW_LABELS: [&str; 1] = [FOCUS_SURFACE_LABEL];
const RECOVERABLE_WINDOW_LABELS: [&str; 1] = ["main"];
const DISPLAY_CHANGE_SUBCLASS_ID: usize = 0x4e_41_52_52_4f;
const WM_SETTING_CHANGE: u32 = 0x001a;
const WM_DISPLAY_CHANGE: u32 = 0x007e;
const WM_TIMECHANGE: u32 = 0x001e;
const WM_POWER_BROADCAST: u32 = 0x0218;
const WM_MOVING: u32 = 0x0216;
const WM_ENTERSIZEMOVE: u32 = 0x0231;
const WM_EXITSIZEMOVE: u32 = 0x0232;
const WM_DPICHANGED: u32 = 0x02e0;
const WM_NC_DESTROY: u32 = 0x0082;
const SPI_SETWORKAREA: usize = 0x002f;
const PBT_APM_SUSPEND: usize = 0x0004;
const PBT_APM_RESUME_CRITICAL: usize = 0x0006;
const PBT_APM_RESUME_SUSPEND: usize = 0x0007;
const PBT_APM_RESUME_AUTOMATIC: usize = 0x0012;
const USER_DEFAULT_SCREEN_DPI: u32 = 96;
const MONITOR_DEFAULTTONEAREST: u32 = 2;

type RawHwnd = *mut c_void;
type SubclassProc =
    Option<unsafe extern "system" fn(RawHwnd, u32, usize, isize, usize, usize) -> isize>;

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct WinRect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
#[derive(Default)]
struct CursorPoint {
    x: i32,
    y: i32,
}

#[derive(Clone, Copy)]
struct SnapGrip {
    cursor: PhysicalPoint,
    proposal: PhysicalPoint,
}

impl SnapGrip {
    fn proposal_at(self, cursor: PhysicalPoint) -> Option<PhysicalPoint> {
        Some(PhysicalPoint {
            x: i32::try_from(
                i64::from(self.proposal.x) + i64::from(cursor.x) - i64::from(self.cursor.x),
            )
            .ok()?,
            y: i32::try_from(
                i64::from(self.proposal.y) + i64::from(cursor.y) - i64::from(self.cursor.y),
            )
            .ok()?,
        })
    }
}

// The sole Focus HWND processes its move loop on the window thread.
thread_local! {
    static SNAP_GRIP: std::cell::Cell<Option<SnapGrip>> = const { std::cell::Cell::new(None) };
}

fn drag_cursor() -> Option<PhysicalPoint> {
    // Keyboard-initiated moves retain native proposed rectangles.
    const VK_LBUTTON: i32 = 1;
    const VK_RBUTTON: i32 = 2;
    const SM_SWAPBUTTON: i32 = 23;
    let primary = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } == 0 {
        VK_LBUTTON
    } else {
        VK_RBUTTON
    };
    let mut point = CursorPoint::default();
    (unsafe { GetAsyncKeyState(primary) } < 0 && unsafe { GetCursorPos(&mut point) } != 0)
        .then_some(PhysicalPoint {
            x: point.x,
            y: point.y,
        })
}

#[repr(C)]
#[derive(Default)]
struct MonitorInfo {
    size: u32,
    monitor: WinRect,
    work: WinRect,
    flags: u32,
}

#[link(name = "user32")]
unsafe extern "system" {
    fn GetCursorPos(point: *mut CursorPoint) -> i32;
    fn GetAsyncKeyState(key: i32) -> i16;
    fn GetSystemMetrics(index: i32) -> i32;
    #[link_name = "GetWindowRgnBox"]
    fn get_window_rgn_box(hwnd: RawHwnd, rect: *mut WinRect) -> i32;
    #[link_name = "MonitorFromRect"]
    fn monitor_from_rect(rect: *const WinRect, flags: u32) -> RawHwnd;
    #[link_name = "GetMonitorInfoW"]
    fn get_monitor_info(monitor: RawHwnd, info: *mut MonitorInfo) -> i32;
    #[link_name = "GetDpiForWindow"]
    fn get_dpi_for_window(hwnd: RawHwnd) -> u32;
}

#[link(name = "comctl32")]
unsafe extern "system" {
    #[link_name = "SetWindowSubclass"]
    fn set_window_subclass(
        hwnd: RawHwnd,
        subclass_proc: SubclassProc,
        subclass_id: usize,
        reference_data: usize,
    ) -> i32;

    #[link_name = "RemoveWindowSubclass"]
    fn remove_window_subclass(
        hwnd: RawHwnd,
        subclass_proc: SubclassProc,
        subclass_id: usize,
    ) -> i32;

    #[link_name = "DefSubclassProc"]
    fn def_subclass_proc(hwnd: RawHwnd, message: u32, wparam: usize, lparam: isize) -> isize;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    #[link_name = "GetTickCount64"]
    fn get_tick_count_64() -> u64;
}

static DISPLAY_APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();
static RECOVERY_PENDING: AtomicBool = AtomicBool::new(false);
static RECOVERY_DIRTY: AtomicBool = AtomicBool::new(false);
static INTERACTIVE_MOVE_ACTIVE: AtomicBool = AtomicBool::new(false);
static RECOVERY_SUSPENSIONS: AtomicUsize = AtomicUsize::new(0);
static DPI_REGION_REFRESH_PENDING: AtomicBool = AtomicBool::new(false);
static DPI_REGION_REFRESH_DIRTY: AtomicBool = AtomicBool::new(false);
static PENDING_DPI_X: AtomicU32 = AtomicU32::new(USER_DEFAULT_SCREEN_DPI);

pub(crate) struct DisplayRecoveryGuard;

pub(crate) fn suspend_focus_display_recovery() -> DisplayRecoveryGuard {
    RECOVERY_SUSPENSIONS.fetch_add(1, Ordering::AcqRel);
    DisplayRecoveryGuard
}

impl Drop for DisplayRecoveryGuard {
    fn drop(&mut self) {
        if RECOVERY_SUSPENSIONS.fetch_sub(1, Ordering::AcqRel) == 1
            && RECOVERY_DIRTY.load(Ordering::Acquire)
            && !INTERACTIVE_MOVE_ACTIVE.load(Ordering::Acquire)
        {
            schedule_display_recovery();
        }
    }
}

fn recovery_suspended(interactive_move: bool, explicit_suspensions: usize) -> bool {
    interactive_move || explicit_suspensions != 0
}

fn display_recovery_suspended() -> bool {
    recovery_suspended(
        INTERACTIVE_MOVE_ACTIVE.load(Ordering::Acquire),
        RECOVERY_SUSPENSIONS.load(Ordering::Acquire),
    )
}

pub fn install_display_change_observer(app: &tauri::App) -> Result<(), io::Error> {
    DISPLAY_APP_HANDLE.set(app.handle().clone()).map_err(|_| {
        io::Error::other("display/power observer app handle was already initialized")
    })?;

    let mut installed_hwnds = Vec::new();
    for label in OBSERVED_WINDOW_LABELS {
        let result = (|| -> Result<RawHwnd, io::Error> {
            let window = app.get_webview_window(label).ok_or_else(|| {
                io::Error::other(format!(
                    "{label} missing during display/power observer setup"
                ))
            })?;
            let hwnd = window
                .hwnd()
                .map_err(|error| io::Error::other(format!("resolve {label} HWND: {error}")))?;
            let raw_hwnd = hwnd.0 as isize as RawHwnd;
            if unsafe {
                set_window_subclass(
                    raw_hwnd,
                    Some(display_change_subclass_proc),
                    DISPLAY_CHANGE_SUBCLASS_ID,
                    0,
                )
            } == 0
            {
                return Err(io::Error::other(format!(
                    "SetWindowSubclass failed for {label} display/power observer"
                )));
            }
            Ok(raw_hwnd)
        })();
        match result {
            Ok(hwnd) => installed_hwnds.push(hwnd),
            Err(error) => {
                for hwnd in installed_hwnds {
                    unsafe {
                        remove_window_subclass(
                            hwnd,
                            Some(display_change_subclass_proc),
                            DISPLAY_CHANGE_SUBCLASS_ID,
                        );
                    }
                }
                return Err(error);
            }
        }
    }

    Ok(())
}

fn is_display_geometry_change(message: u32, wparam: usize) -> bool {
    message == WM_DISPLAY_CHANGE
        || message == WM_DPICHANGED
        || (message == WM_SETTING_CHANGE && wparam == SPI_SETWORKAREA)
}

fn dpi_x_from_wparam(wparam: usize) -> u32 {
    (wparam & 0xffff) as u32
}

fn dpi_scale(dpi: u32) -> Option<f64> {
    (dpi != 0).then_some(f64::from(dpi) / f64::from(USER_DEFAULT_SCREEN_DPI))
}

fn should_refresh_timer_region_for_interactive_dpi(
    message: u32,
    interactive_move: bool,
    explicit_suspensions: usize,
) -> bool {
    message == WM_DPICHANGED && interactive_move && explicit_suspensions == 0
}

fn is_power_resume_event(event: usize) -> bool {
    matches!(
        event,
        PBT_APM_RESUME_CRITICAL | PBT_APM_RESUME_SUSPEND | PBT_APM_RESUME_AUTOMATIC
    )
}

/** Modify Win32's proposed WM_MOVING rectangle without moving the HWND
 * separately or involving the renderer. Region bounds (not the 700-DIP host
 * envelope) control the bottom-corner anchor. If Win32 cannot report a valid
 * DPI, monitor or committed clipped region, preserve the native free drag.
 */
fn snap_timer_moving_rect(hwnd: RawHwnd, lparam: isize) -> Option<bool> {
    let grip = SNAP_GRIP.take();
    if lparam == 0 || crate::current_focus_surface_mode() != Some(crate::FocusSurfaceMode::Timer) {
        return None;
    }
    let proposed = unsafe { &mut *(lparam as *mut WinRect) };
    let (Ok(host_width), Ok(host_height)) = (
        u32::try_from(i64::from(proposed.right) - i64::from(proposed.left)),
        u32::try_from(i64::from(proposed.bottom) - i64::from(proposed.top)),
    ) else {
        return None;
    };
    if host_width == 0 || host_height == 0 {
        return None;
    }
    let mut region = WinRect::default();
    if unsafe { get_window_rgn_box(hwnd, &mut region) } == 0 || region.left != 0 || region.top != 0
    {
        return None;
    }
    let (Ok(visible_width), Ok(visible_height)) = (
        u32::try_from(i64::from(region.right) - i64::from(region.left)),
        u32::try_from(i64::from(region.bottom) - i64::from(region.top)),
    ) else {
        return None;
    };
    if visible_width == 0
        || visible_height == 0
        || visible_width > host_width
        || visible_height > host_height
    {
        return None;
    }

    let (Ok(width_i32), Ok(height_i32)) =
        (i32::try_from(visible_width), i32::try_from(visible_height))
    else {
        return None;
    };
    let native = PhysicalPoint {
        x: proposed.left,
        y: proposed.top,
    };
    let cursor = drag_cursor();
    let intended = match (grip, cursor) {
        (Some(grip), Some(cursor)) => grip.proposal_at(cursor)?,
        _ => native,
    };
    let visible_right = intended.x.checked_add(width_i32)?;
    let visible_bottom = intended.y.checked_add(height_i32)?;
    let visible_rect = WinRect {
        left: intended.x,
        top: intended.y,
        right: visible_right,
        bottom: visible_bottom,
    };
    let monitor = unsafe { monitor_from_rect(&visible_rect, MONITOR_DEFAULTTONEAREST) };
    if monitor.is_null() {
        return None;
    }
    let mut info = MonitorInfo {
        size: std::mem::size_of::<MonitorInfo>() as u32,
        ..MonitorInfo::default()
    };
    if unsafe { get_monitor_info(monitor, &mut info) } == 0 {
        return None;
    }
    let (Ok(work_width), Ok(work_height)) = (
        u32::try_from(i64::from(info.work.right) - i64::from(info.work.left)),
        u32::try_from(i64::from(info.work.bottom) - i64::from(info.work.top)),
    ) else {
        return None;
    };
    let dpi = unsafe { get_dpi_for_window(hwnd) };
    if dpi == 0 {
        return None;
    }
    let inset = (crate::FOCUS_PANEL_EDGE_INSET_DIP * f64::from(dpi)
        / f64::from(USER_DEFAULT_SCREEN_DPI))
    .round() as u32;
    // A corner is acquired within two Panel-margin units on both axes.
    let anchor = timer_corner_snap_position(
        PhysicalRect {
            position: PhysicalPoint {
                x: info.work.left,
                y: info.work.top,
            },
            size: PhysicalSize {
                width: work_width,
                height: work_height,
            },
        },
        PhysicalSize {
            width: visible_width,
            height: visible_height,
        },
        intended,
        inset,
        inset.saturating_mul(2),
    );
    let anchor = anchor.ok()?;
    let target = anchor.unwrap_or(intended);
    if anchor.is_none() && target == native {
        return None;
    }
    let (Ok(right), Ok(bottom)) = (
        i32::try_from(i64::from(target.x) + i64::from(host_width)),
        i32::try_from(i64::from(target.y) + i64::from(host_height)),
    ) else {
        return None;
    };
    proposed.left = target.x;
    proposed.top = target.y;
    proposed.right = right;
    proposed.bottom = bottom;
    if anchor.is_some() {
        // Once snapped, Windows can rebase each new proposal on the snapped
        // position. Keep the original cursor-to-window offset until breakaway.
        SNAP_GRIP.set(cursor.map(|cursor| {
            grip.unwrap_or(SnapGrip {
                cursor,
                proposal: native,
            })
        }));
    }
    Some(anchor.is_some())
}

unsafe extern "system" fn display_change_subclass_proc(
    hwnd: RawHwnd,
    message: u32,
    wparam: usize,
    lparam: isize,
    subclass_id: usize,
    _reference_data: usize,
) -> isize {
    move_trace::record(
        hwnd,
        message,
        wparam,
        lparam,
        move_trace::Stage::Received,
        None,
        None,
    );
    if message == WM_ENTERSIZEMOVE {
        SNAP_GRIP.set(None);
        INTERACTIVE_MOVE_ACTIVE.store(true, Ordering::Release);
        if let Some(app) = DISPLAY_APP_HANDLE.get() {
            crate::floating_placement::begin_user_timer_move(app);
        }
    } else if message == WM_MOVING {
        // Preserve the Tauri/window subclass chain before applying the final
        // proposed rectangle; Win32 requires TRUE when WM_MOVING was handled.
        let result = unsafe { def_subclass_proc(hwnd, message, wparam, lparam) };
        move_trace::record(
            hwnd,
            message,
            wparam,
            lparam,
            move_trace::Stage::AfterSubclass,
            Some(result),
            None,
        );
        let adjustment = if INTERACTIVE_MOVE_ACTIVE.load(Ordering::Acquire) {
            snap_timer_moving_rect(hwnd, lparam)
        } else {
            None
        };
        move_trace::record(
            hwnd,
            message,
            wparam,
            lparam,
            move_trace::Stage::AfterSnap,
            Some(result),
            Some(adjustment == Some(true)),
        );
        if adjustment.is_some() {
            return 1;
        }
        return result;
    } else if message == WM_EXITSIZEMOVE {
        SNAP_GRIP.set(None);
        INTERACTIVE_MOVE_ACTIVE.store(false, Ordering::Release);
        if let Some(app) = DISPLAY_APP_HANDLE.get() {
            crate::floating_placement::finish_user_timer_move(app);
        }
        if RECOVERY_DIRTY.load(Ordering::Acquire) {
            schedule_display_recovery();
        }
    } else if message == WM_DPICHANGED {
        SNAP_GRIP.set(None);
        if should_refresh_timer_region_for_interactive_dpi(
            message,
            INTERACTIVE_MOVE_ACTIVE.load(Ordering::Acquire),
            RECOVERY_SUSPENSIONS.load(Ordering::Acquire),
        ) {
            schedule_focus_region_refresh_for_dpi(dpi_x_from_wparam(wparam));
        }
        // Keep the existing full recovery dirty while an interactive move is
        // active. It will resize/reposition the fixed host only after
        // WM_EXITSIZEMOVE, so recovery cannot fight the user's drag.
        schedule_display_recovery();
    } else if is_display_geometry_change(message, wparam) {
        schedule_display_recovery();
    } else if message == WM_TIMECHANGE {
        invalidate_planning_clock();
    } else if message == WM_POWER_BROADCAST {
        handle_power_broadcast(wparam);
        if is_power_resume_event(wparam) {
            invalidate_planning_clock();
            schedule_display_recovery();
        }
    } else if message == WM_NC_DESTROY {
        SNAP_GRIP.set(None);
        INTERACTIVE_MOVE_ACTIVE.store(false, Ordering::Release);
        let _ = unsafe {
            remove_window_subclass(hwnd, Some(display_change_subclass_proc), subclass_id)
        };
    }

    let result = unsafe { def_subclass_proc(hwnd, message, wparam, lparam) };
    move_trace::record(
        hwnd,
        message,
        wparam,
        lparam,
        move_trace::Stage::AfterDefault,
        Some(result),
        None,
    );
    result
}

pub(crate) fn focus_interactive_move_active() -> bool {
    INTERACTIVE_MOVE_ACTIVE.load(Ordering::Acquire)
}

fn invalidate_planning_clock() {
    // The persistent Focus host observes Windows broadcasts for both webviews.
    if let Some(app) = DISPLAY_APP_HANDLE.get() {
        if let Err(error) = app.emit("board-data-invalidated", ()) {
            eprintln!("Planning clock refresh failed: {error}");
        }
    }
}

fn handle_power_broadcast(event: usize) {
    if !matches!(
        event,
        PBT_APM_SUSPEND
            | PBT_APM_RESUME_CRITICAL
            | PBT_APM_RESUME_SUSPEND
            | PBT_APM_RESUME_AUTOMATIC
    ) {
        return;
    }

    let Some(app_handle) = DISPLAY_APP_HANDLE.get() else {
        eprintln!("Windows power event arrived before the Narro app handle was available");
        return;
    };
    // Pair the power tick with the service clock after acquiring timer state.
    let power_tick_ms = || unsafe { get_tick_count_64() };
    let timer_service = app_handle.state::<TimerService>();
    let result = if event == PBT_APM_SUSPEND {
        timer_service.handle_power_suspend(app_handle, power_tick_ms)
    } else {
        timer_service.handle_power_resume(app_handle, power_tick_ms)
    };
    if let Err(error) = result {
        eprintln!("Windows power-event timer handling failed: {error}");
    }
}

fn schedule_focus_region_refresh_for_dpi(dpi_x: u32) {
    let Some(scale_factor) = dpi_scale(dpi_x) else {
        return;
    };

    PENDING_DPI_X.store(dpi_x, Ordering::Release);
    DPI_REGION_REFRESH_DIRTY.store(true, Ordering::Release);
    if DPI_REGION_REFRESH_PENDING.swap(true, Ordering::AcqRel) {
        return;
    }

    let Some(app_handle) = DISPLAY_APP_HANDLE.get().cloned() else {
        DPI_REGION_REFRESH_DIRTY.store(false, Ordering::Release);
        DPI_REGION_REFRESH_PENDING.store(false, Ordering::Release);
        eprintln!("Focus DPI region refresh arrived before the Narro app handle was available");
        return;
    };

    tauri::async_runtime::spawn(async move {
        let refresh_handle = app_handle.clone();
        if let Err(error) = app_handle.run_on_main_thread(move || {
            DPI_REGION_REFRESH_DIRTY.store(false, Ordering::Release);
            let latest_dpi = PENDING_DPI_X.load(Ordering::Acquire);
            let latest_scale = dpi_scale(latest_dpi).unwrap_or(scale_factor);

            if let Err(error) =
                crate::refresh_open_timer_region_for_dpi_change(&refresh_handle, latest_scale)
            {
                eprintln!("Floating Timer DPI-region refresh failed: {error}");
            }

            DPI_REGION_REFRESH_PENDING.store(false, Ordering::Release);
            if DPI_REGION_REFRESH_DIRTY.load(Ordering::Acquire) {
                schedule_focus_region_refresh_for_dpi(PENDING_DPI_X.load(Ordering::Acquire));
            }
        }) {
            DPI_REGION_REFRESH_PENDING.store(false, Ordering::Release);
            eprintln!("Failed to schedule Focus DPI-region refresh on the main thread: {error}");
        }
    });
}

fn schedule_display_recovery() {
    RECOVERY_DIRTY.store(true, Ordering::Release);
    if display_recovery_suspended() {
        return;
    }
    if RECOVERY_PENDING.swap(true, Ordering::AcqRel) {
        return;
    }

    let Some(app_handle) = DISPLAY_APP_HANDLE.get().cloned() else {
        RECOVERY_DIRTY.store(false, Ordering::Release);
        RECOVERY_PENDING.store(false, Ordering::Release);
        eprintln!("Display topology changed before the Narro app handle was available");
        return;
    };

    tauri::async_runtime::spawn(async move {
        let recovery_handle = app_handle.clone();
        if let Err(error) = app_handle.run_on_main_thread(move || {
            // A drag or a protected Focus transition can start after this pass
            // was queued. Keep DIRTY set until the window can safely move.
            if display_recovery_suspended() {
                RECOVERY_PENDING.store(false, Ordering::Release);
                // The guard may have dropped while PENDING was still true.
                // Recheck after releasing it so that wake-up is not lost.
                if !display_recovery_suspended() {
                    schedule_display_recovery();
                }
                return;
            }
            // This pass observes the latest topology at execution time. If another display
            // event arrives while recovery is running, RECOVERY_DIRTY becomes true again and
            // schedules a follow-up pass after the current one releases RECOVERY_PENDING.
            RECOVERY_DIRTY.store(false, Ordering::Release);
            match recover_visible_windows(&recovery_handle) {
                Ok(moved_labels) if !moved_labels.is_empty() => {
                    println!(
                        "Display topology recovery moved window(s): {}",
                        moved_labels.join(", ")
                    );
                }
                Ok(_) => {}
                Err(error) => eprintln!("Display topology recovery failed: {error}"),
            }

            match crate::revalidate_open_focus_panel_after_display_change(&recovery_handle) {
                Ok(true) => {
                    println!("Display topology recovery revalidated the open Focus Panel");
                }
                Ok(false) => {}
                Err(error) => eprintln!(
                    "Focus Panel selected-monitor revalidation failed after visible-area recovery: {error}"
                ),
            }

            let timer_recovery_ok = match crate::revalidate_open_timer_after_display_change(
                &recovery_handle,
            ) {
                Ok(true) => {
                    println!("Display topology recovery resized or moved the open Timer");
                    true
                }
                Ok(false) => true,
                Err(error) => {
                    eprintln!("Floating Timer visible-area recovery failed after display change: {error}");
                    false
                }
            };

            if timer_recovery_ok {
                if let Err(error) = crate::floating_placement::save_if_timer_visible(&recovery_handle) {
                    eprintln!("Floating Timer placement revalidation failed after display change: {error}");
                }
            }

            RECOVERY_PENDING.store(false, Ordering::Release);
            if RECOVERY_DIRTY.load(Ordering::Acquire) {
                schedule_display_recovery();
            }
        }) {
            RECOVERY_PENDING.store(false, Ordering::Release);
            eprintln!("Failed to schedule display topology recovery on the main thread: {error}");
        }
    });
}

fn monitor_work_area(monitor: &tauri::window::Monitor) -> PhysicalRect {
    let work_area = monitor.work_area();
    PhysicalRect {
        position: PhysicalPoint {
            x: work_area.position.x,
            y: work_area.position.y,
        },
        size: PhysicalSize {
            width: work_area.size.width,
            height: work_area.size.height,
        },
    }
}

fn recover_visible_windows(app_handle: &tauri::AppHandle) -> Result<Vec<&'static str>, io::Error> {
    let monitors = app_handle.available_monitors().map_err(|error| {
        io::Error::other(format!("enumerate monitors after display change: {error}"))
    })?;

    let work_areas: Vec<_> = monitors
        .iter()
        .map(monitor_work_area)
        .filter(|work_area| validate_work_area(*work_area).is_ok())
        .collect();
    let fallback_work_area = app_handle
        .primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| monitor_work_area(&monitor))
        .filter(|work_area| validate_work_area(*work_area).is_ok())
        .or_else(|| work_areas.first().copied())
        .ok_or_else(|| {
            io::Error::other("Windows reported no valid work area after display change")
        })?;

    let mut moved_labels = Vec::new();
    let mut failures = Vec::new();

    for label in RECOVERABLE_WINDOW_LABELS {
        // focusSurface uses presentation-aware visible-region recovery below;
        // this generic pass is intentionally limited to ordinary windows.
        let Some(window) = app_handle.get_webview_window(label) else {
            continue;
        };

        match recover_window(&window, &work_areas, fallback_work_area) {
            Ok(true) => moved_labels.push(label),
            Ok(false) => {}
            Err(error) => failures.push(format!("{label}: {error}")),
        }
    }

    if failures.is_empty() {
        Ok(moved_labels)
    } else {
        Err(io::Error::other(failures.join("; ")))
    }
}

fn recover_window(
    window: &tauri::WebviewWindow,
    work_areas: &[PhysicalRect],
    fallback_work_area: PhysicalRect,
) -> Result<bool, String> {
    let minimized = window
        .is_minimized()
        .map_err(|error| format!("read minimized state: {error}"))?;
    let maximized = window
        .is_maximized()
        .map_err(|error| format!("read maximized state: {error}"))?;
    let fullscreen = window
        .is_fullscreen()
        .map_err(|error| format!("read fullscreen state: {error}"))?;
    if minimized || maximized || fullscreen {
        return Ok(false);
    }

    let position = window
        .outer_position()
        .map_err(|error| format!("read outer position: {error}"))?;
    let size = window
        .outer_size()
        .map_err(|error| format!("read outer size: {error}"))?;
    let current_window = PhysicalRect {
        position: PhysicalPoint {
            x: position.x,
            y: position.y,
        },
        size: PhysicalSize {
            width: size.width,
            height: size.height,
        },
    };
    let recovered_position =
        recover_window_top_left(current_window, work_areas, fallback_work_area)
            .map_err(|error| format!("compute visible position: {error}"))?;

    if recovered_position == current_window.position {
        return Ok(false);
    }

    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: recovered_position.x,
            y: recovered_position.y,
        }))
        .map_err(|error| format!("move into visible work area: {error}"))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_geometry_messages_schedule_recovery() {
        assert!(is_display_geometry_change(WM_DISPLAY_CHANGE, 0));
        assert!(is_display_geometry_change(WM_DPICHANGED, 0));
        assert!(is_display_geometry_change(
            WM_SETTING_CHANGE,
            SPI_SETWORKAREA
        ));
    }

    #[test]
    fn dpi_message_extracts_monitor_scale() {
        let packed = usize::from(120_u16) | (usize::from(120_u16) << 16);
        assert_eq!(dpi_x_from_wparam(packed), 120);
        assert_eq!(dpi_scale(120), Some(1.25));
        assert_eq!(dpi_scale(96), Some(1.0));
        assert_eq!(dpi_scale(0), None);
    }

    #[test]
    fn interactive_dpi_refresh_skips_programmatic_moves() {
        assert!(should_refresh_timer_region_for_interactive_dpi(
            WM_DPICHANGED,
            true,
            0
        ));
        assert!(!should_refresh_timer_region_for_interactive_dpi(
            WM_DPICHANGED,
            false,
            0
        ));
        assert!(!should_refresh_timer_region_for_interactive_dpi(
            WM_DPICHANGED,
            true,
            1
        ));
        assert!(!should_refresh_timer_region_for_interactive_dpi(
            WM_DISPLAY_CHANGE,
            true,
            0
        ));
    }

    #[test]
    fn unrelated_window_messages_do_not_schedule_display_recovery() {
        assert!(!is_display_geometry_change(WM_SETTING_CHANGE, 0));
        assert!(!is_display_geometry_change(WM_POWER_BROADCAST, 0));
        assert!(!is_display_geometry_change(WM_ENTERSIZEMOVE, 0));
        assert!(!is_display_geometry_change(WM_EXITSIZEMOVE, 0));
        assert!(!is_display_geometry_change(WM_NC_DESTROY, 0));
    }

    #[test]
    fn interactive_or_programmatic_moves_defer_display_recovery() {
        assert!(recovery_suspended(true, 0));
        assert!(recovery_suspended(false, 1));
        assert!(recovery_suspended(true, 1));
        assert!(!recovery_suspended(false, 0));
    }

    #[test]
    fn native_move_loop_messages_are_distinct_from_geometry_notifications() {
        assert_eq!(WM_ENTERSIZEMOVE, 0x0231);
        assert_eq!(WM_EXITSIZEMOVE, 0x0232);
        assert_ne!(WM_ENTERSIZEMOVE, WM_DPICHANGED);
        assert_ne!(WM_EXITSIZEMOVE, WM_DPICHANGED);
    }

    #[test]
    fn only_resume_power_events_request_display_revalidation() {
        assert!(!is_power_resume_event(PBT_APM_SUSPEND));
        assert!(is_power_resume_event(PBT_APM_RESUME_CRITICAL));
        assert!(is_power_resume_event(PBT_APM_RESUME_SUSPEND));
        assert!(is_power_resume_event(PBT_APM_RESUME_AUTOMATIC));
    }
}

#[cfg(test)]
mod snap_grip_tests {
    use super::*;

    #[test]
    fn small_steps_can_leave_and_reacquire_the_same_corner() {
        let work = PhysicalRect {
            position: PhysicalPoint { x: 0, y: 0 },
            size: PhysicalSize {
                width: 2560,
                height: 1080,
            },
        };
        let visible = PhysicalSize {
            width: 340,
            height: 110,
        };
        let corner = PhysicalPoint { x: 2204, y: 16 };
        let grip = SnapGrip {
            cursor: PhysicalPoint { x: 2210, y: 51 },
            proposal: corner,
        };
        for (cursor_x, cursor_y, expected) in [
            (2191, 60, Some(corner)),
            (2172, 69, None),
            (1830, 231, None),
            (2191, 60, Some(corner)),
        ] {
            let intended = grip
                .proposal_at(PhysicalPoint {
                    x: cursor_x,
                    y: cursor_y,
                })
                .unwrap();
            assert_eq!(
                timer_corner_snap_position(work, visible, intended, 16, 32).unwrap(),
                expected
            );
        }
    }
}
