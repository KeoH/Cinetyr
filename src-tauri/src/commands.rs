use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use cinetyr_core::{
    build_ffmpeg_job, extract_waveform, generate_thumbnail, parse_progress_block, parse_srt,
    preflight_check, refresh_sequence as core_refresh_sequence,
    scan_media_paths as core_scan_media_paths, serialize_srt, AudioProbe, CinetyrProject,
    ExportOptions, ExportProgressEvent, MediaAsset, ScanResult, SubtitleCue,
};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

use crate::{ActiveExport, AllowedPathsState, ExportState};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub identifier: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStatus {
    pub available: bool,
    pub version_line: String,
    pub path_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub success: bool,
    pub cancelled: bool,
    pub output_path: String,
    pub command_line: String,
    pub stderr_log: String,
    pub elapsed_secs: f64,
    pub error: Option<String>,
}

fn authorize_asset(allowed: &AllowedPathsState, asset: &MediaAsset) {
    match asset {
        MediaAsset::ImageSequence {
            frame_files,
            thumbnail_path,
            ..
        } => {
            for f in frame_files {
                allowed.allow(Path::new(&f.path));
            }
            if let Some(ref t) = thumbnail_path {
                allowed.allow(Path::new(t));
            }
        }
        MediaAsset::StaticImage {
            file_path,
            thumbnail_path,
            ..
        } => {
            allowed.allow(Path::new(file_path));
            if let Some(ref t) = thumbnail_path {
                allowed.allow(Path::new(t));
            }
        }
        MediaAsset::AudioFile { file_path, .. } => {
            allowed.allow(Path::new(file_path));
        }
    }
}

#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Cinetyr".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        identifier: "dev.cinetyr.studio".into(),
    }
}

#[tauri::command]
pub fn scan_media_paths(
    paths: Vec<String>,
    recursive: bool,
    default_fps: u32,
    force_single_frame: bool,
    allowed: State<'_, AllowedPathsState>,
) -> Result<ScanResult, String> {
    let res = core_scan_media_paths(&paths, recursive, default_fps, force_single_frame)
        .map_err(|e| e.to_string())?;
    for asset in &res.assets {
        authorize_asset(&allowed, asset);
    }
    Ok(res)
}

#[tauri::command]
pub fn refresh_sequence(
    asset: MediaAsset,
    allowed: State<'_, AllowedPathsState>,
) -> Result<MediaAsset, String> {
    let refreshed = core_refresh_sequence(&asset).map_err(|e| e.to_string())?;
    authorize_asset(&allowed, &refreshed);
    Ok(refreshed)
}

#[tauri::command]
pub fn generate_thumbnails(
    app: AppHandle,
    source_paths: Vec<String>,
    max_width: Option<u32>,
    allowed: State<'_, AllowedPathsState>,
) -> Result<HashMap<String, String>, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("cinetyr-cache"))
        .join("thumbnails");
    let width = max_width.unwrap_or(240);
    let mut map = HashMap::new();
    for src in source_paths {
        let p = PathBuf::from(&src);
        if let Ok(out) = generate_thumbnail(&p, &cache_dir, width) {
            allowed.allow(&out);
            map.insert(src, out.to_string_lossy().to_string());
        }
    }
    Ok(map)
}

#[tauri::command]
pub fn extract_audio_waveform(
    file_path: String,
    bucket_count: Option<usize>,
) -> Result<AudioProbe, String> {
    extract_waveform(Path::new(&file_path), bucket_count.unwrap_or(256)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_project(path: String, mut project: CinetyrProject) -> Result<(), String> {
    project.touch();
    let json = serde_json::to_string_pretty(&project).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("Failed to save project: {e}"))
}

#[tauri::command]
pub fn load_project(
    path: String,
    allowed: State<'_, AllowedPathsState>,
) -> Result<CinetyrProject, String> {
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read project: {e}"))?;
    let project: CinetyrProject =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid project JSON: {e}"))?;
    for asset in &project.assets {
        authorize_asset(&allowed, asset);
    }
    Ok(project)
}

#[tauri::command]
pub fn import_srt(path: String, track_id: String, fps: u32) -> Result<Vec<SubtitleCue>, String> {
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read SRT: {e}"))?;
    Ok(parse_srt(&raw, &track_id, fps))
}

#[tauri::command]
pub fn export_srt(path: String, cues: Vec<SubtitleCue>, fps: u32) -> Result<(), String> {
    let content = serialize_srt(&cues, fps);
    fs::write(&path, content).map_err(|e| format!("Failed to write SRT: {e}"))
}

#[tauri::command]
pub async fn check_ffmpeg_sidecar(app: AppHandle) -> SidecarStatus {
    let cmd = match app.shell().sidecar("ffmpeg") {
        Ok(c) => c.args(["-version"]),
        Err(e) => {
            return SidecarStatus {
                available: false,
                version_line: format!("Sidecar lookup error: {e}"),
                path_hint: "ffmpeg".into(),
            };
        }
    };
    match cmd.output().await {
        Ok(out) => {
            let text = String::from_utf8_lossy(&out.stdout);
            let first = text.lines().next().unwrap_or("ffmpeg").to_string();
            SidecarStatus {
                available: out.status.success(),
                version_line: first,
                path_hint: "sidecar: ffmpeg".into(),
            }
        }
        Err(e) => SidecarStatus {
            available: false,
            version_line: e.to_string(),
            path_hint: "ffmpeg".into(),
        },
    }
}

#[tauri::command]
pub async fn start_export(
    app: AppHandle,
    project: CinetyrProject,
    options: ExportOptions,
    on_progress: Channel<ExportProgressEvent>,
    export_state: State<'_, ExportState>,
) -> Result<ExportResult, String> {
    let preflight = preflight_check(&project, &options);
    if !preflight.ok {
        return Err(preflight.errors.join(" | "));
    }

    let job = build_ffmpeg_job(&project, &options).map_err(|e| e.to_string())?;
    let cmd_display = format!("ffmpeg {}", job.args.join(" "));
    let start = Instant::now();

    let sidecar = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("FFmpeg sidecar unavailable: {e}"))?
        .args(&job.args);

    let (mut rx, child) = sidecar
        .spawn()
        .map_err(|e| format!("Failed to spawn FFmpeg sidecar: {e}"))?;

    {
        let mut guard = export_state
            .0
            .lock()
            .map_err(|_| "Export state lock poisoned".to_string())?;
        *guard = Some(ActiveExport {
            child: Some(child),
            temp_dir: job.temp_dir.clone(),
            output_path: job.output_path.clone(),
            cancelled: false,
        });
    }

    let mut stderr_log = String::new();
    let mut progress_kv: HashMap<String, String> = HashMap::new();
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut exit_code: Option<i32> = None;

    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                for line in text.lines() {
                    if let Some((k, v)) = line.split_once('=') {
                        let key = k.trim().to_string();
                        let val = v.trim().to_string();
                        progress_kv.insert(key.clone(), val);
                        if key == "progress" {
                            let is_end = progress_kv
                                .get("progress")
                                .map(|s| s == "end")
                                .unwrap_or(false);
                            if is_end || last_emit.elapsed() >= Duration::from_millis(120) {
                                if let Some(ev) = parse_progress_block(
                                    &progress_kv,
                                    job.total_frames,
                                    start.elapsed().as_secs_f64(),
                                ) {
                                    let _ = on_progress.send(ev);
                                    last_emit = Instant::now();
                                }
                            }
                            progress_kv.clear();
                        }
                    }
                }
            }
            CommandEvent::Stderr(bytes) => {
                let chunk = String::from_utf8_lossy(&bytes);
                if stderr_log.len() < 32_000 {
                    stderr_log.push_str(&chunk);
                }
            }
            CommandEvent::Terminated(payload) => {
                exit_code = payload.code;
                break;
            }
            CommandEvent::Error(err) => {
                stderr_log.push_str(&format!("\nProcess error: {err}"));
                break;
            }
            _ => {}
        }
    }

    let was_cancelled = {
        let mut guard = export_state
            .0
            .lock()
            .map_err(|_| "Export state lock poisoned".to_string())?;
        guard
            .take()
            .map(|active| active.cancelled)
            .unwrap_or(false)
    };

    let _ = fs::remove_dir_all(&job.temp_dir);

    if was_cancelled {
        let _ = fs::remove_file(&job.output_path);
        return Ok(ExportResult {
            success: false,
            cancelled: true,
            output_path: options.output_path,
            command_line: cmd_display,
            stderr_log,
            elapsed_secs: start.elapsed().as_secs_f64(),
            error: Some("Export cancelled by user.".into()),
        });
    }

    if exit_code == Some(0) {
        let _ = on_progress.send(ExportProgressEvent {
            current_frame: job.total_frames,
            total_frames: job.total_frames,
            percent: 100.0,
            fps: (job.total_frames as f64 / start.elapsed().as_secs_f64().max(0.01)) as f32,
            speed: "done".into(),
            elapsed_secs: start.elapsed().as_secs_f64(),
            eta_secs: 0.0,
            status: "end".into(),
        });
        Ok(ExportResult {
            success: true,
            cancelled: false,
            output_path: options.output_path,
            command_line: cmd_display,
            stderr_log,
            elapsed_secs: start.elapsed().as_secs_f64(),
            error: None,
        })
    } else {
        let _ = fs::remove_file(&job.output_path);
        Ok(ExportResult {
            success: false,
            cancelled: false,
            output_path: options.output_path,
            command_line: cmd_display,
            stderr_log: stderr_log.clone(),
            elapsed_secs: start.elapsed().as_secs_f64(),
            error: Some(format!(
                "FFmpeg exited with code {:?}. Check technical log for details.",
                exit_code
            )),
        })
    }
}

#[tauri::command]
pub fn cancel_export(export_state: State<'_, ExportState>) -> Result<bool, String> {
    let mut guard = export_state
        .0
        .lock()
        .map_err(|_| "Export state lock poisoned".to_string())?;
    if let Some(ref mut active) = *guard {
        active.cancelled = true;
        if let Some(child) = active.child.take() {
            let _ = child.kill();
        }
        let _ = fs::remove_dir_all(&active.temp_dir);
        let _ = fs::remove_file(&active.output_path);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub fn reveal_in_folder(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .reveal_item_in_dir(Path::new(&path))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_media_file(app: AppHandle, path: String) -> Result<(), String> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}
