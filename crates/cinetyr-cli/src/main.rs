use std::collections::HashMap;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Instant;

use cinetyr_core::{
    build_ffmpeg_job, new_id, parse_progress_block, parse_srt, scan_celari_bundle,
    scan_media_paths, serialize_srt, CinetyrProject, Clip, ExportOptions, ExportPreset,
    MediaAsset, RateControl, SpeedPreset, SubtitleCue, SubtitleMode, TrackKind,
};
use serde_json::{json, Value};

fn load_project(path: &str) -> Result<CinetyrProject, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed to read {path}: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("Invalid project JSON: {e}"))
}

fn save_project(path: &str, project: &mut CinetyrProject) -> Result<(), String> {
    project.touch();
    let raw = serde_json::to_string_pretty(project).map_err(|e| e.to_string())?;
    fs::write(path, raw).map_err(|e| format!("Failed to write {path}: {e}"))
}

fn parse_preset(s: &str) -> ExportPreset {
    match s.to_ascii_lowercase().as_str() {
        "h265" | "high-compression" | "highcompressionh265" => ExportPreset::HighCompressionH265,
        "webm" | "vp9" | "alpha" | "webalphavp9webm" => ExportPreset::WebAlphaVp9Webm,
        "prores" | "mov" | "master" | "masterprores4444mov" => ExportPreset::MasterProRes4444Mov,
        "divyr" | "divyr-cinematic" | "divyrcinematicmp4" => ExportPreset::DivyrCinematicMp4,
        _ => ExportPreset::WebH264Mp4,
    }
}

fn find_flag(args: &[String], flag: &str) -> Option<String> {
    args.windows(2)
        .find(|w| w[0] == flag)
        .map(|w| w[1].clone())
}

fn render_project(project: &CinetyrProject, opts: &ExportOptions) -> Result<Value, String> {
    let job = build_ffmpeg_job(project, opts).map_err(|e| e.to_string())?;
    let start = Instant::now();
    let mut child = Command::new("ffmpeg")
        .args(&job.args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to launch ffmpeg: {e}"))?;

    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        let mut block: HashMap<String, String> = HashMap::new();
        for line in reader.lines().map_while(Result::ok) {
            if let Some((k, v)) = line.split_once('=') {
                block.insert(k.trim().to_string(), v.trim().to_string());
                if k.trim() == "progress" {
                    if let Some(ev) =
                        parse_progress_block(&block, job.total_frames, start.elapsed().as_secs_f64())
                    {
                        eprintln!(
                            "[render] {:>5.1}% ({}/{}) {} {}",
                            ev.percent, ev.current_frame, ev.total_frames, ev.speed, ev.status
                        );
                    }
                    block.clear();
                }
            }
        }
    }

    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let _ = fs::remove_dir_all(&job.temp_dir);
    if !out.status.success() {
        let _ = fs::remove_file(&job.output_path);
        return Err(format!(
            "FFmpeg failed ({}): {}",
            out.status,
            String::from_utf8_lossy(&out.stderr)
        ));
    }

    Ok(json!({
        "outputPath": job.output_path,
        "totalFrames": job.total_frames,
        "elapsedSecs": start.elapsed().as_secs_f64()
    }))
}

fn import_celari_into_project(
    project: &mut CinetyrProject,
    bundle_path: &str,
    at_frame: Option<u64>,
) -> Result<Value, String> {
    let res = scan_celari_bundle(Path::new(bundle_path), project.settings.fps)
        .map_err(|e| e.to_string())?;
    let insert_frame = at_frame.unwrap_or_else(|| project.total_frames());
    let video_track = project
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Video)
        .map(|t| t.id.clone())
        .ok_or_else(|| "No video track in project".to_string())?;
    let audio_track = project
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Audio)
        .map(|t| t.id.clone());

    let mut added_clips = Vec::new();
    for asset in res.assets {
        let dur = asset.default_duration_frames(
            project.settings.fps,
            project.settings.default_static_seconds,
        );
        let name = asset.name().to_string();
        let id = asset.id().to_string();
        let is_audio = matches!(asset, MediaAsset::AudioFile { .. });
        project.assets.push(asset);

        if is_audio {
            if let Some(ref at_id) = audio_track {
                let clip = Clip::new(id, at_id.clone(), name, insert_frame, dur);
                added_clips.push(clip.id.clone());
                project.clips.push(clip);
            }
        } else {
            let clip = Clip::new(id, video_track.clone(), name, insert_frame, dur);
            added_clips.push(clip.id.clone());
            project.clips.push(clip);
        }
    }

    Ok(json!({
        "insertedAtFrame": insert_frame,
        "addedClips": added_clips,
        "warnings": res.warnings
    }))
}

fn mcp_tools() -> Value {
    json!([
        {
            "name": "cinetyr_scan_media",
            "description": "Scan files or directories for PNG sequences, static PNGs, audio files, or Celari manifest bundles.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "paths": { "type": "array", "items": { "type": "string" } },
                    "recursive": { "type": "boolean" },
                    "defaultFps": { "type": "number" }
                },
                "required": ["paths"]
            }
        },
        {
            "name": "cinetyr_create_project",
            "description": "Create a new empty .cinetyr.json project file.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "name": { "type": "string" },
                    "width": { "type": "number" },
                    "height": { "type": "number" },
                    "fps": { "type": "number" }
                },
                "required": ["path", "name"]
            }
        },
        {
            "name": "cinetyr_get_project",
            "description": "Read a .cinetyr.json project summary and full JSON.",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" } },
                "required": ["path"]
            }
        },
        {
            "name": "cinetyr_import_celari_scene",
            "description": "Import a Celari export bundle directory (manifest_export.json + PNG sequence + WAV) into a project timeline.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string" },
                    "bundlePath": { "type": "string" },
                    "atFrame": { "type": "number" }
                },
                "required": ["projectPath", "bundlePath"]
            }
        },
        {
            "name": "cinetyr_add_clip",
            "description": "Add a clip referencing an imported asset to a track in the project.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string" },
                    "assetId": { "type": "string" },
                    "trackId": { "type": "string" },
                    "startFrame": { "type": "number" },
                    "durationFrames": { "type": "number" }
                },
                "required": ["projectPath", "assetId", "startFrame"]
            }
        },
        {
            "name": "cinetyr_add_subtitle",
            "description": "Add a subtitle cue to the project's subtitle track.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string" },
                    "startFrame": { "type": "number" },
                    "endFrame": { "type": "number" },
                    "text": { "type": "string" }
                },
                "required": ["projectPath", "startFrame", "endFrame", "text"]
            }
        },
        {
            "name": "cinetyr_export_srt",
            "description": "Export project subtitles to an .srt file.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string" },
                    "outputPath": { "type": "string" }
                },
                "required": ["projectPath", "outputPath"]
            }
        },
        {
            "name": "cinetyr_render_video",
            "description": "Render a .cinetyr.json project to final video via FFmpeg.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string" },
                    "outputPath": { "type": "string" },
                    "preset": { "type": "string" },
                    "burnInSubtitles": { "type": "boolean" },
                    "omitAudio": { "type": "boolean" }
                },
                "required": ["projectPath", "outputPath"]
            }
        }
    ])
}

fn call_mcp_tool(name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "cinetyr_scan_media" => {
            let paths: Vec<String> = args["paths"]
                .as_array()
                .ok_or("Missing paths array")?
                .iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect();
            let recursive = args["recursive"].as_bool().unwrap_or(false);
            let fps = args["defaultFps"].as_u64().unwrap_or(24) as u32;
            let res = scan_media_paths(&paths, recursive, fps, false).map_err(|e| e.to_string())?;
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "cinetyr_create_project" => {
            let path = args["path"].as_str().ok_or("Missing path")?;
            let proj_name = args["name"].as_str().ok_or("Missing name")?;
            let width = args["width"].as_u64().unwrap_or(1920) as u32;
            let height = args["height"].as_u64().unwrap_or(1080) as u32;
            let fps = args["fps"].as_u64().unwrap_or(24) as u32;
            let mut proj = CinetyrProject::new(proj_name, width, height, fps);
            save_project(path, &mut proj)?;
            Ok(json!({ "path": path, "projectId": proj.id }))
        }
        "cinetyr_get_project" => {
            let path = args["path"].as_str().ok_or("Missing path")?;
            let proj = load_project(path)?;
            serde_json::to_value(proj).map_err(|e| e.to_string())
        }
        "cinetyr_import_celari_scene" => {
            let proj_path = args["projectPath"].as_str().ok_or("Missing projectPath")?;
            let bundle_path = args["bundlePath"].as_str().ok_or("Missing bundlePath")?;
            let at_frame = args["atFrame"].as_u64();
            let mut proj = load_project(proj_path)?;
            let summary = import_celari_into_project(&mut proj, bundle_path, at_frame)?;
            save_project(proj_path, &mut proj)?;
            Ok(summary)
        }
        "cinetyr_add_clip" => {
            let proj_path = args["projectPath"].as_str().ok_or("Missing projectPath")?;
            let asset_id = args["assetId"].as_str().ok_or("Missing assetId")?;
            let start_frame = args["startFrame"].as_u64().unwrap_or(0);
            let mut proj = load_project(proj_path)?;
            let asset = proj
                .asset_by_id(asset_id)
                .ok_or_else(|| format!("Asset not found: {asset_id}"))?;
            let is_audio = matches!(asset, MediaAsset::AudioFile { .. });
            let default_dur = asset.default_duration_frames(
                proj.settings.fps,
                proj.settings.default_static_seconds,
            );
            let asset_name = asset.name().to_string();
            let track_id = args["trackId"]
                .as_str()
                .map(String::from)
                .or_else(|| {
                    proj.tracks
                        .iter()
                        .find(|t| {
                            if is_audio {
                                t.kind == TrackKind::Audio
                            } else {
                                t.kind == TrackKind::Video
                            }
                        })
                        .map(|t| t.id.clone())
                })
                .ok_or("No suitable track found")?;
            let duration = args["durationFrames"].as_u64().unwrap_or(default_dur);
            let clip = Clip::new(asset_id, track_id, asset_name, start_frame, duration);
            let clip_id = clip.id.clone();
            proj.clips.push(clip);
            save_project(proj_path, &mut proj)?;
            Ok(json!({ "clipId": clip_id }))
        }
        "cinetyr_add_subtitle" => {
            let proj_path = args["projectPath"].as_str().ok_or("Missing projectPath")?;
            let start_frame = args["startFrame"].as_u64().unwrap_or(0);
            let end_frame = args["endFrame"].as_u64().unwrap_or(start_frame + 48);
            let text = args["text"].as_str().ok_or("Missing text")?;
            let mut proj = load_project(proj_path)?;
            let track_id = proj
                .tracks
                .iter()
                .find(|t| t.kind == TrackKind::Subtitle)
                .map(|t| t.id.clone())
                .ok_or("No subtitle track found")?;
            let cue = SubtitleCue {
                id: new_id("sub"),
                track_id,
                start_frame,
                end_frame: end_frame.max(start_frame + 1),
                text: text.to_string(),
            };
            let id = cue.id.clone();
            proj.subtitles.push(cue);
            save_project(proj_path, &mut proj)?;
            Ok(json!({ "subtitleId": id }))
        }
        "cinetyr_export_srt" => {
            let proj_path = args["projectPath"].as_str().ok_or("Missing projectPath")?;
            let out_path = args["outputPath"].as_str().ok_or("Missing outputPath")?;
            let proj = load_project(proj_path)?;
            let srt = serialize_srt(&proj.subtitles, proj.settings.fps);
            fs::write(out_path, srt).map_err(|e| e.to_string())?;
            Ok(json!({ "outputPath": out_path, "count": proj.subtitles.len() }))
        }
        "cinetyr_render_video" => {
            let proj_path = args["projectPath"].as_str().ok_or("Missing projectPath")?;
            let out_path = args["outputPath"].as_str().ok_or("Missing outputPath")?;
            let preset = args["preset"]
                .as_str()
                .map(parse_preset)
                .unwrap_or(ExportPreset::WebH264Mp4);
            let burn_in = args["burnInSubtitles"].as_bool().unwrap_or(false);
            let omit_audio = args["omitAudio"].as_bool().unwrap_or(false);
            let proj = load_project(proj_path)?;
            render_project(
                &proj,
                &ExportOptions {
                    output_path: out_path.to_string(),
                    preset,
                    width: proj.settings.width,
                    height: proj.settings.height,
                    fps: proj.settings.fps,
                    use_in_out_range: false,
                    background_color: proj.settings.background_color.clone(),
                    rate_control: RateControl::Crf(18),
                    speed_preset: SpeedPreset::Balanced,
                    omit_audio,
                    loudnorm_lufs: None,
                    subtitle_mode: if burn_in {
                        SubtitleMode::BurnIn
                    } else {
                        SubtitleMode::None
                    },
                },
            )
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}

fn run_mcp_stdio() -> Result<(), String> {
    let stdin = io::stdin();
    let mut stdout = io::stdout();

    for line in stdin.lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                let err = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                writeln!(stdout, "{err}").ok();
                stdout.flush().ok();
                continue;
            }
        };

        let id = req.get("id").cloned();
        let method = req["method"].as_str().unwrap_or("");
        let response = match method {
            "initialize" => Some(json!({
                "jsonrpc": "2.0",
                "id": id.unwrap_or(Value::Null),
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "cinetyr-mcp",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }
            })),
            "notifications/initialized" => None,
            "ping" => Some(json!({
                "jsonrpc": "2.0",
                "id": id.unwrap_or(Value::Null),
                "result": {}
            })),
            "tools/list" => Some(json!({
                "jsonrpc": "2.0",
                "id": id.unwrap_or(Value::Null),
                "result": { "tools": mcp_tools() }
            })),
            "tools/call" => {
                let name = req["params"]["name"].as_str().unwrap_or("");
                let params = req["params"].get("arguments").cloned().unwrap_or(json!({}));
                let result = match call_mcp_tool(name, &params) {
                    Ok(val) => json!({
                        "content": [{ "type": "text", "text": serde_json::to_string_pretty(&val).unwrap_or_default() }],
                        "isError": false
                    }),
                    Err(msg) => json!({
                        "content": [{ "type": "text", "text": msg }],
                        "isError": true
                    }),
                };
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id.unwrap_or(Value::Null),
                    "result": result
                }))
            }
            _ => id.map(|rid| {
                json!({
                    "jsonrpc": "2.0",
                    "id": rid,
                    "error": { "code": -32601, "message": format!("Method not found: {method}") }
                })
            }),
        };

        if let Some(resp) = response {
            writeln!(stdout, "{resp}").map_err(|e| e.to_string())?;
            stdout.flush().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn print_help() {
    println!(
        "cinetyr-cli {} — Headless CLI & MCP server for Cinetyr\n\n\
         Commands:\n  \
         scan <path...> [--recursive] [--fps N]\n  \
         new <project.cinetyr.json> [--name NAME] [--width W] [--height H] [--fps N]\n  \
         import-celari --project <file> <celari_dir> [--at FRAME]\n  \
         import-srt --project <file> <subtitles.srt>\n  \
         export-srt --project <file> <output.srt>\n  \
         render --project <file> --output <video> [--preset web-h264|h265|webm|prores|divyr] [--burn-subtitles] [--omit-audio]\n  \
         mcp  (start stdio JSON-RPC 2.0 MCP server)",
        env!("CARGO_PKG_VERSION")
    );
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first().map(String::as_str) else {
        print_help();
        return;
    };
    let rest = &args[1..];

    let res: Result<(), String> = match cmd {
        "scan" => {
            let recursive = rest.iter().any(|a| a == "--recursive");
            let fps = find_flag(rest, "--fps")
                .and_then(|s| s.parse().ok())
                .unwrap_or(24);
            let paths: Vec<String> = rest
                .iter()
                .filter(|a| !a.starts_with("--") && a.as_str() != fps.to_string())
                .cloned()
                .collect();
            scan_media_paths(&paths, recursive, fps, false)
                .map_err(|e| e.to_string())
                .and_then(|r| {
                    println!("{}", serde_json::to_string_pretty(&r).unwrap());
                    Ok(())
                })
        }
        "new" => {
            let Some(out) = rest.first() else {
                eprintln!("Missing output project path.");
                std::process::exit(1);
            };
            let name = find_flag(rest, "--name").unwrap_or_else(|| "Untitled Cinematic".into());
            let width = find_flag(rest, "--width")
                .and_then(|s| s.parse().ok())
                .unwrap_or(1920);
            let height = find_flag(rest, "--height")
                .and_then(|s| s.parse().ok())
                .unwrap_or(1080);
            let fps = find_flag(rest, "--fps")
                .and_then(|s| s.parse().ok())
                .unwrap_or(24);
            let mut proj = CinetyrProject::new(name, width, height, fps);
            save_project(out, &mut proj).map(|_| println!("Created {out}"))
        }
        "import-celari" => {
            let proj_path = find_flag(rest, "--project").ok_or("Missing --project");
            let at_frame = find_flag(rest, "--at").and_then(|s| s.parse().ok());
            let bundle = rest
                .iter()
                .rev()
                .find(|a| !a.starts_with("--"))
                .ok_or("Missing Celari export directory");
            match (proj_path, bundle) {
                (Ok(pp), Ok(bp)) => load_project(&pp).and_then(|mut proj| {
                    let out = import_celari_into_project(&mut proj, bp, at_frame)?;
                    save_project(&pp, &mut proj)?;
                    println!("{}", serde_json::to_string_pretty(&out).unwrap());
                    Ok(())
                }),
                (Err(e), _) | (_, Err(e)) => Err(e.to_string()),
            }
        }
        "import-srt" => {
            let Some(proj_path) = find_flag(rest, "--project") else {
                eprintln!("Missing --project");
                std::process::exit(1);
            };
            let Some(srt_path) = rest.iter().rev().find(|a| !a.starts_with("--")) else {
                eprintln!("Missing .srt file path");
                std::process::exit(1);
            };
            load_project(&proj_path).and_then(|mut proj| {
                let raw = fs::read_to_string(srt_path).map_err(|e| e.to_string())?;
                let track_id = proj
                    .tracks
                    .iter()
                    .find(|t| t.kind == TrackKind::Subtitle)
                    .map(|t| t.id.clone())
                    .ok_or("No subtitle track")?;
                let cues = parse_srt(&raw, &track_id, proj.settings.fps);
                let count = cues.len();
                proj.subtitles.extend(cues);
                save_project(&proj_path, &mut proj)?;
                println!("Imported {count} subtitle cue(s).");
                Ok(())
            })
        }
        "export-srt" => {
            let Some(proj_path) = find_flag(rest, "--project") else {
                eprintln!("Missing --project");
                std::process::exit(1);
            };
            let Some(out_path) = rest.iter().rev().find(|a| !a.starts_with("--")) else {
                eprintln!("Missing output .srt path");
                std::process::exit(1);
            };
            load_project(&proj_path).and_then(|proj| {
                let srt = serialize_srt(&proj.subtitles, proj.settings.fps);
                fs::write(out_path, srt).map_err(|e| e.to_string())?;
                println!("Exported {} cue(s) to {out_path}", proj.subtitles.len());
                Ok(())
            })
        }
        "render" => {
            let proj_path = find_flag(rest, "--project").ok_or("Missing --project");
            let out_path = find_flag(rest, "--output").ok_or("Missing --output");
            let preset = find_flag(rest, "--preset")
                .map(|s| parse_preset(&s))
                .unwrap_or(ExportPreset::WebH264Mp4);
            let burn_in = rest.iter().any(|a| a == "--burn-subtitles");
            let omit_audio = rest.iter().any(|a| a == "--omit-audio");
            match (proj_path, out_path) {
                (Ok(pp), Ok(op)) => load_project(&pp).and_then(|proj| {
                    let result = render_project(
                        &proj,
                        &ExportOptions {
                            output_path: op,
                            preset,
                            width: proj.settings.width,
                            height: proj.settings.height,
                            fps: proj.settings.fps,
                            use_in_out_range: false,
                            background_color: proj.settings.background_color.clone(),
                            rate_control: RateControl::Crf(18),
                            speed_preset: SpeedPreset::Balanced,
                            omit_audio,
                            loudnorm_lufs: None,
                            subtitle_mode: if burn_in {
                                SubtitleMode::BurnIn
                            } else {
                                SubtitleMode::None
                            },
                        },
                    )?;
                    println!("{}", serde_json::to_string_pretty(&result).unwrap());
                    Ok(())
                }),
                (Err(e), _) | (_, Err(e)) => Err(e.to_string()),
            }
        }
        "mcp" => run_mcp_stdio(),
        "-h" | "--help" | "help" => {
            print_help();
            Ok(())
        }
        other => Err(format!("Unknown command: {other}")),
    };

    if let Err(err) = res {
        eprintln!("Error: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_tools_list_contains_expected_tools() {
        let tools = mcp_tools();
        let names: Vec<&str> = tools
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert!(names.contains(&"cinetyr_scan_media"));
        assert!(names.contains(&"cinetyr_import_celari_scene"));
        assert!(names.contains(&"cinetyr_render_video"));
        assert!(names.contains(&"cinetyr_export_srt"));
    }

    #[test]
    fn mcp_create_and_subtitle_roundtrip() {
        let dir = std::env::temp_dir().join(format!("cinetyr_cli_test_{}", new_id("t")));
        fs::create_dir_all(&dir).unwrap();
        let proj_path = dir.join("test.cinetyr.json").to_string_lossy().to_string();
        let srt_path = dir.join("out.srt").to_string_lossy().to_string();

        call_mcp_tool(
            "cinetyr_create_project",
            &json!({ "path": proj_path, "name": "MCP Test", "width": 1280, "height": 720, "fps": 24 }),
        )
        .unwrap();
        call_mcp_tool(
            "cinetyr_add_subtitle",
            &json!({ "projectPath": proj_path, "startFrame": 12, "endFrame": 60, "text": "Opening line" }),
        )
        .unwrap();
        call_mcp_tool(
            "cinetyr_export_srt",
            &json!({ "projectPath": proj_path, "outputPath": srt_path }),
        )
        .unwrap();

        let srt = fs::read_to_string(&srt_path).unwrap();
        assert!(srt.contains("Opening line"));
        let _ = fs::remove_dir_all(&dir);
    }
}
