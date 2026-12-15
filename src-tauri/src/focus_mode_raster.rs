//! Finite Panel/Timer raster composition and native animation envelopes.
use crate::error::{CommandError, CommandResult};

pub(crate) struct Image {
    pub size: tauri::PhysicalSize<u32>,
    pub bgra: Vec<u8>,
}

#[cfg(windows)]
pub(crate) fn decode(png: &[u8], size: tauri::PhysicalSize<u32>) -> CommandResult<Image> {
    Ok(Image {
        size,
        bgra: crate::focus_frame_capture::compact_bgra(png, size.width, size.height)?,
    })
}
#[cfg(not(windows))]
pub(crate) fn decode(_: &[u8], _: tauri::PhysicalSize<u32>) -> CommandResult<Image> {
    Err(CommandError::new(
        "FOCUS_MODE_RASTER_FAILED",
        "mode raster requires Windows",
    ))
}

fn invalid() -> CommandError {
    CommandError::new(
        "FOCUS_MODE_RASTER_FAILED",
        "invalid transition image or geometry",
    )
}

fn byte_count(size: tauri::PhysicalSize<u32>) -> CommandResult<usize> {
    if size.width == 0 || size.height == 0 || size.width > 4096 || size.height > 4096 {
        return Err(invalid());
    }
    Ok(size.width as usize * size.height as usize * 4)
}

pub(crate) fn envelope(
    from_height: f64,
    to_height: f64,
    scale: f64,
    outer: tauri::PhysicalSize<u32>,
    progress: f64,
) -> CommandResult<tauri::PhysicalSize<u32>> {
    if !progress.is_finite()
        || !(0.0..=1.0).contains(&progress)
        || !scale.is_finite()
        || scale <= 0.0
        || !from_height.is_finite()
        || !to_height.is_finite()
        || from_height <= 0.0
        || to_height <= 0.0
    {
        return Err(invalid());
    }
    let visible = tauri::PhysicalSize {
        width: ((crate::timer_region::FOCUS_HOST_WIDTH_LOGICAL * scale).round() as u32)
            .min(outer.width),
        height: (((from_height + (to_height - from_height) * progress) * scale).round() as u32)
            .min(outer.height),
    };
    byte_count(visible)?;
    Ok(visible)
}

// Endpoint-preserving resampling keeps the bottom semantic row visible even
// when a tall Panel is represented inside a smaller intermediate envelope.
fn source_offset(image: &Image, destination: tauri::PhysicalSize<u32>, x: u32, y: u32) -> usize {
    let axis = |point: u32, output: u32, input: u32| {
        if output <= 1 {
            0
        } else {
            (u64::from(point) * u64::from(input - 1) / u64::from(output - 1)) as u32
        }
    };
    let sx = axis(x, destination.width, image.size.width);
    let sy = axis(y, destination.height, image.size.height);
    (sy as usize * image.size.width as usize + sx as usize) * 4
}

pub(crate) fn compose(
    outgoing: &Image,
    incoming: &Image,
    visible: tauri::PhysicalSize<u32>,
    progress: f64,
) -> CommandResult<Vec<u8>> {
    let count = byte_count(visible)?;
    if outgoing.bgra.len() != byte_count(outgoing.size)?
        || incoming.bgra.len() != byte_count(incoming.size)?
        || !progress.is_finite()
        || !(0.0..=1.0).contains(&progress)
    {
        return Err(invalid());
    }
    let incoming_weight = (progress * 256.0).round() as u32;
    let mut frame = vec![0; count];
    for y in 0..visible.height {
        for x in 0..visible.width {
            let old = source_offset(outgoing, visible, x, y);
            let new = source_offset(incoming, visible, x, y);
            let destination = (y as usize * visible.width as usize + x as usize) * 4;
            for channel in 0..3 {
                frame[destination + channel] = ((u32::from(outgoing.bgra[old + channel])
                    * (256 - incoming_weight)
                    + u32::from(incoming.bgra[new + channel]) * incoming_weight
                    + 128)
                    / 256) as u8;
            }
            frame[destination + 3] = 255;
        }
    }
    Ok(frame)
}

// The full-image crossfade is not a safe fallback for Panel <-> Timer:
// both source images contain the same live task title and time at different
// coordinates. On a missing measured cleanplate choose one complete surface
// at each frame, so the task is never simultaneously painted in two places.
// Keep the chosen surface at native scale. Cropping reveals only the rows
// that fit; any extra area is shell background, never stretched task text.
// The measured v4 compositor still owns smooth shared-element motion.
pub(crate) fn compose_single_semantic_surface(
    outgoing: &Image,
    incoming: &Image,
    visible: tauri::PhysicalSize<u32>,
    progress: f64,
) -> CommandResult<Vec<u8>> {
    if !progress.is_finite() || !(0.0..=1.0).contains(&progress) {
        return Err(invalid());
    }
    let source = if progress < 0.5 { outgoing } else { incoming };
    let count = byte_count(visible)?;
    if source.bgra.len() != byte_count(source.size)? {
        return Err(invalid());
    }

    let source_stride = source.size.width as usize * 4;
    let visible_stride = visible.width as usize * 4;
    let copied_bytes = visible_stride.min(source_stride);
    let copied_rows = visible.height.min(source.size.height) as usize;
    let background_offset =
        (source.size.height as usize - 1) * source_stride + (source.size.width as usize / 2) * 4;
    let background = &source.bgra[background_offset..background_offset + 4];
    let mut frame = vec![0; count];
    for (y, row) in frame.chunks_exact_mut(visible_stride).enumerate() {
        let painted_width = if y < copied_rows {
            let start = y * source_stride;
            row[..copied_bytes].copy_from_slice(&source.bgra[start..start + copied_bytes]);
            copied_bytes
        } else {
            0
        };
        for pixel in row[painted_width..].chunks_exact_mut(4) {
            pixel.copy_from_slice(background);
        }
    }
    Ok(frame)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_panel_sprite_path_never_crossfades_two_semantic_title_sources() {
        let old = Image {
            size: tauri::PhysicalSize::new(2, 1),
            bgra: vec![10, 10, 10, 255, 0, 0, 0, 255],
        };
        let new = Image {
            size: tauri::PhysicalSize::new(2, 1),
            bgra: vec![0, 0, 0, 255, 240, 240, 240, 255],
        };
        for step in 0..=100 {
            let progress = f64::from(step) / 100.0;
            let frame = compose_single_semantic_surface(&old, &new, old.size, progress)
                .expect("single semantic source");
            assert!(
                frame == old.bgra || frame == new.bgra,
                "a fallback frame may not contain both glyph locations"
            );
        }
        assert!(compose_single_semantic_surface(&old, &new, old.size, f64::NAN).is_err());
    }

    #[test]
    fn missing_panel_plate_does_not_squash_or_stretch_task_rows() {
        let panel = Image {
            size: tauri::PhysicalSize::new(1, 7),
            bgra: [10, 100, 100, 30, 40, 50, 200]
                .into_iter()
                .flat_map(|shade| [shade, shade, shade, 255])
                .collect(),
        };
        let timer = Image {
            size: tauri::PhysicalSize::new(1, 2),
            bgra: vec![111, 111, 111, 255, 17, 17, 17, 255],
        };
        let envelope = tauri::PhysicalSize::new(1, 4);
        for (from, to, panel_progress, timer_progress) in
            [(&panel, &timer, 0.4, 0.6), (&timer, &panel, 0.6, 0.4)]
        {
            assert_eq!(
                compose_single_semantic_surface(from, to, envelope, panel_progress).unwrap(),
                panel.bgra[..16],
                "Panel rows at native y retain their height; clipped bottom rows cannot bleed in",
            );
            assert_eq!(
                compose_single_semantic_surface(from, to, envelope, timer_progress).unwrap(),
                [111, 111, 111, 255, 17, 17, 17, 255, 17, 17, 17, 255, 17, 17, 17, 255],
                "the Timer is painted once and the uncovered envelope uses its shell color",
            );
        }
    }

    #[test]
    fn missing_panel_plate_can_pad_a_narrower_source_without_repeating_content() {
        let source = Image {
            size: tauri::PhysicalSize::new(2, 1),
            bgra: vec![200, 200, 200, 255, 17, 17, 17, 255],
        };
        let visible = tauri::PhysicalSize::new(3, 1);
        assert_eq!(
            compose_single_semantic_surface(&source, &source, visible, 0.5).unwrap(),
            [200, 200, 200, 255, 17, 17, 17, 255, 17, 17, 17, 255],
        );
    }

    #[test]
    fn intermediate_frame_contains_complete_bottom_row_instead_of_panel_crop() {
        let outgoing = Image {
            size: tauri::PhysicalSize::new(1, 1),
            bgra: vec![0, 0, 0, 255],
        };
        let incoming = Image {
            size: tauri::PhysicalSize::new(1, 3),
            bgra: vec![10, 10, 10, 255, 100, 100, 100, 255, 240, 240, 240, 255],
        };
        assert_eq!(
            compose(&outgoing, &incoming, tauri::PhysicalSize::new(1, 2), 0.5).unwrap(),
            [5, 5, 5, 255, 120, 120, 120, 255]
        );
    }
    #[test]
    fn exact_endpoints_and_cross_dpi_geometry_are_preserved() {
        let old = Image {
            size: tauri::PhysicalSize::new(1, 2),
            bgra: vec![10, 20, 30, 255, 40, 50, 60, 255],
        };
        let new = Image {
            size: tauri::PhysicalSize::new(1, 2),
            bgra: vec![70, 80, 90, 255, 100, 110, 120, 255],
        };
        assert_eq!(compose(&old, &new, old.size, 0.0).unwrap(), old.bgra);
        assert_eq!(compose(&old, &new, new.size, 1.0).unwrap(), new.bgra);
        for scale in [1.0, 1.25] {
            let outer = tauri::PhysicalSize::new(425, 875);
            let first = envelope(110.0, 700.0, scale, outer, 0.0).unwrap();
            let last = envelope(110.0, 700.0, scale, outer, 1.0).unwrap();
            assert_eq!(first.height, (110.0_f64 * scale).round() as u32);
            assert_eq!(last.height, (700.0_f64 * scale).round() as u32);
            assert_eq!(last.width, (340.0_f64 * scale).round() as u32);
        }
    }
    #[test]
    fn malformed_images_and_nonfinite_geometry_fail_before_native_allocation() {
        let malformed = Image {
            size: tauri::PhysicalSize::new(1, 1),
            bgra: vec![],
        };
        assert!(compose(&malformed, &malformed, malformed.size, 0.5).is_err());
        assert!(envelope(110.0, 700.0, f64::NAN, malformed.size, 0.5).is_err());
        assert!(envelope(110.0, 700.0, 1.0, malformed.size, 2.0).is_err());
    }
}
