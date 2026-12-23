mod commands;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use tauri::http::{header, Response, StatusCode};
use tauri::Manager;
use tauri_plugin_shell::process::CommandChild;

#[derive(Default)]
pub struct AllowedPathsState(pub RwLock<HashSet<PathBuf>>);

impl AllowedPathsState {
    pub fn allow(&self, path: &Path) {
        if let Ok(canon) = fs::canonicalize(path) {
            if let Ok(mut set) = self.0.write() {
                set.insert(canon);
            }
        }
    }

    pub fn is_allowed(&self, path: &Path) -> bool {
        let Ok(canon) = fs::canonicalize(path) else {
            return false;
        };
        let Ok(set) = self.0.read() else {
            return false;
        };
        set.contains(&canon)
    }
}

pub struct ActiveExport {
    pub child: Option<CommandChild>,
    pub temp_dir: PathBuf,
    pub output_path: PathBuf,
    pub cancelled: bool,
}

#[derive(Default)]
pub struct ExportState(pub Arc<Mutex<Option<ActiveExport>>>);

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("wav") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("flac") => "audio/flac",
        _ => "application/octet-stream",
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AllowedPathsState::default())
        .manage(ExportState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .register_uri_scheme_protocol("cinetyr-media", |ctx, request| {
            let query = request.uri().query().unwrap_or("");
            let raw_path = query
                .split('&')
                .find_map(|pair| pair.strip_prefix("path="))
                .map(percent_decode)
                .unwrap_or_default();

            if raw_path.is_empty() {
                return Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(b"Missing path parameter".to_vec())
                    .unwrap();
            }

            let target = PathBuf::from(&raw_path);
            let allowed = ctx.app_handle().state::<AllowedPathsState>();
            if !allowed.is_allowed(&target) {
                return Response::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(b"Path not authorized".to_vec())
                    .unwrap();
            }

            match fs::read(&target) {
                Ok(bytes) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, mime_for_path(&target))
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                    .header(header::CACHE_CONTROL, "private, max-age=3600")
                    .body(bytes)
                    .unwrap(),
                Err(_) => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(b"File not found".to_vec())
                    .unwrap(),
            }
        })
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = win.set_icon(icon);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::scan_media_paths,
            commands::refresh_sequence,
            commands::generate_thumbnails,
            commands::extract_audio_waveform,
            commands::save_project,
            commands::load_project,
            commands::import_srt,
            commands::export_srt,
            commands::check_ffmpeg_sidecar,
            commands::start_export,
            commands::cancel_export,
            commands::reveal_in_folder,
            commands::open_media_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cinetyr");
}
