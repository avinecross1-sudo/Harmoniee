//! Harmoniee standalone app (M6). The UI is the same web panel as the Photoshop
//! plugin; this side adds what a browser page can't do: read any pixel on the
//! screen (the eyedropper), write and read files the user picks, and a global
//! shortcut that samples under the pointer while another program has focus.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

/// A square of screen pixels around the pointer, `size` × `size`, row by row as
/// RGB bytes. (`px`, `py`) is the pixel under the pointer: the middle one,
/// except near a screen edge.
#[derive(Serialize, Clone)]
struct ScreenSample {
    x: i32,
    y: i32,
    size: u32,
    px: u32,
    py: u32,
    rgb: Vec<u8>,
}

/// Pointer position in the coordinates xcap uses for monitors: physical pixels
/// on Windows and Linux (X11), points on macOS.
fn pointer(app: &AppHandle) -> Result<(f64, f64), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        use core_graphics::event::CGEvent;
        use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
        let source = CGEventSource::new(CGEventSourceStateID::HIDSystemState)
            .map_err(|_| "Couldn't read the pointer position".to_string())?;
        let event = CGEvent::new(source).map_err(|_| "Couldn't read the pointer position".to_string())?;
        let p = event.location();
        Ok((p.x, p.y))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let p = app.cursor_position().map_err(|e| e.to_string())?;
        Ok((p.x, p.y))
    }
}

fn sample_at(x: f64, y: f64, size: u32) -> Result<ScreenSample, String> {
    let size = size.clamp(1, 31) | 1; // odd, so there is a middle pixel
    let (xi, yi) = (x.floor() as i32, y.floor() as i32);
    let monitor = xcap::Monitor::from_point(xi, yi).map_err(|e| format!("No screen under the pointer: {e}"))?;
    let (mx, my) = (monitor.x().map_err(|e| e.to_string())?, monitor.y().map_err(|e| e.to_string())?);
    let (mw, mh) = (monitor.width().map_err(|e| e.to_string())?, monitor.height().map_err(|e| e.to_string())?);
    if mw == 0 || mh == 0 {
        return Err("The screen under the pointer reports no size".into());
    }
    let side = size.min(mw).min(mh);
    let half = (side / 2) as i32;
    // Region relative to the monitor, kept inside it near the edges.
    let rx = (xi - mx - half).clamp(0, (mw - side) as i32) as u32;
    let ry = (yi - my - half).clamp(0, (mh - side) as i32) as u32;
    let image = monitor
        .capture_region(rx, ry, side, side)
        .map_err(|e| format!("Couldn't read the screen: {e}"))?;
    let (iw, ih) = (image.width(), image.height());
    if iw == 0 || ih == 0 {
        return Err("The screen capture came back empty".into());
    }
    // On high-DPI macOS screens one point is several pixels: pick the pixel in the
    // middle of each point so the grid is `side` × `side` either way.
    let mut rgb = Vec::with_capacity((side * side * 3) as usize);
    for gy in 0..side {
        for gx in 0..side {
            let px = (((gx as f64 + 0.5) * iw as f64 / side as f64) as u32).min(iw - 1);
            let py = (((gy as f64 + 0.5) * ih as f64 / side as f64) as u32).min(ih - 1);
            let p = image.get_pixel(px, py).0;
            rgb.extend_from_slice(&p[..3]);
        }
    }
    let px = ((xi - mx) - rx as i32).clamp(0, side as i32 - 1) as u32;
    let py = ((yi - my) - ry as i32).clamp(0, side as i32 - 1) as u32;
    Ok(ScreenSample { x: xi, y: yi, size: side, px, py, rgb })
}

/// The pixels around the pointer, for the eyedropper's live preview.
#[tauri::command]
fn sample_screen(app: AppHandle, size: u32) -> Result<ScreenSample, String> {
    let (x, y) = pointer(&app)?;
    sample_at(x, y, size)
}

/// Writes a file the user chose in the save dialog.
#[tauri::command]
fn write_file(path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, data).map_err(|e| e.to_string())
}

/// Reads a file the user chose in the open dialog (at most 64 MB).
#[tauri::command]
fn read_file(path: String) -> Result<tauri::ipc::Response, String> {
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 64 * 1024 * 1024 {
        return Err("That file is too large (over 64 MB)".into());
    }
    // Sent as raw bytes (an ArrayBuffer on the page), not a JSON number list.
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

/// Shortcut that picks the color under the pointer from anywhere.
const PICK_SHORTCUT: &str = "CommandOrControl+Alt+H";

#[tauri::command]
fn pick_shortcut() -> &'static str {
    PICK_SHORTCUT
}

pub fn run() {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let result = pointer(app).and_then(|(x, y)| sample_at(x, y, 1));
                    match result {
                        Ok(s) => { let _ = app.emit("global-pick", s); }
                        Err(e) => { let _ = app.emit("global-pick-error", e); }
                    }
                })
                .build(),
        )
        .setup(|app| {
            // A shortcut another program already owns is not fatal: the Pick button still works.
            if let Err(e) = app.global_shortcut().register(PICK_SHORTCUT) {
                eprintln!("global shortcut unavailable: {e}");
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title("Harmoniee");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sample_screen, write_file, read_file, pick_shortcut])
        .run(tauri::generate_context!())
        .expect("error while running Harmoniee");
}

#[cfg(test)]
mod tests {
    use super::sample_at;

    /// Reads a real screen. Set HARMONIEE_PROBE="x,y,#rrggbb" with something of that
    /// color on screen at (x, y), e.g. the app's own base chip under Xvfb.
    #[test]
    fn samples_the_screen() {
        let Ok(probe) = std::env::var("HARMONIEE_PROBE") else { return };
        let parts: Vec<&str> = probe.split(',').collect();
        let (x, y): (f64, f64) = (parts[0].parse().unwrap(), parts[1].parse().unwrap());
        let s = sample_at(x, y, 11).expect("sample");
        assert_eq!(s.size, 11);
        let i = ((s.py * s.size + s.px) * 3) as usize;
        let hex = format!("#{:02X}{:02X}{:02X}", s.rgb[i], s.rgb[i + 1], s.rgb[i + 2]);
        assert_eq!(hex, parts[2].to_uppercase());
        // Near the top-left corner the region is clamped, and (px, py) follows the pointer.
        let c = sample_at(1.0, 2.0, 11).expect("corner");
        assert_eq!((c.px, c.py), (1, 2));
    }
}
