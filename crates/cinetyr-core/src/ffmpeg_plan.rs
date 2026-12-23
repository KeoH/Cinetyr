use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use image::{ImageBuffer, Rgba};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{CinetyrError, Result};
use crate::project::{
    BlendMode, CinetyrProject, Clip, FitMode, MediaAsset, MissingFramePolicy, TrackKind,
};
use crate::srt::serialize_srt;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ExportPreset {
    WebH264Mp4,
    HighCompressionH265,
    WebAlphaVp9Webm,
    MasterProRes4444Mov,
    DivyrCinematicMp4,
}

impl ExportPreset {
    pub fn supports_alpha(self) -> bool {
        matches!(
            self,
            ExportPreset::WebAlphaVp9Webm | ExportPreset::MasterProRes4444Mov
        )
    }

    pub fn requires_even_dimensions(self) -> bool {
        matches!(
            self,
            ExportPreset::WebH264Mp4
                | ExportPreset::HighCompressionH265
                | ExportPreset::WebAlphaVp9Webm
                | ExportPreset::DivyrCinematicMp4
        )
    }

    pub fn extension(self) -> &'static str {
        match self {
            ExportPreset::WebH264Mp4 | ExportPreset::DivyrCinematicMp4 => "mp4",
            ExportPreset::HighCompressionH265 => "mp4",
            ExportPreset::WebAlphaVp9Webm => "webm",
            ExportPreset::MasterProRes4444Mov => "mov",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(tag = "mode", content = "value", rename_all = "camelCase")]
pub enum RateControl {
    Crf(u8),
    BitrateMbps(f32),
}

impl Default for RateControl {
    fn default() -> Self {
        RateControl::Crf(18)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum SpeedPreset {
    Fast,
    #[default]
    Balanced,
    MaxCompression,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum SubtitleMode {
    #[default]
    None,
    BurnIn,
    Soft,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub output_path: String,
    pub preset: ExportPreset,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    #[serde(default)]
    pub use_in_out_range: bool,
    #[serde(default = "default_bg")]
    pub background_color: String,
    #[serde(default)]
    pub rate_control: RateControl,
    #[serde(default)]
    pub speed_preset: SpeedPreset,
    #[serde(default)]
    pub omit_audio: bool,
    pub loudnorm_lufs: Option<f32>,
    #[serde(default)]
    pub subtitle_mode: SubtitleMode,
}

fn default_bg() -> String {
    "#000000".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PreflightReport {
    pub ok: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub range_start: u64,
    pub range_end: u64,
    pub total_frames: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportJob {
    pub args: Vec<String>,
    pub temp_dir: PathBuf,
    pub output_path: PathBuf,
    pub total_frames: u64,
    pub range_start: u64,
    pub range_end: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgressEvent {
    pub current_frame: u64,
    pub total_frames: u64,
    pub percent: f32,
    pub fps: f32,
    pub speed: String,
    pub elapsed_secs: f64,
    pub eta_secs: f64,
    pub status: String,
}

fn resolve_range(project: &CinetyrProject, use_in_out: bool) -> (u64, u64) {
    let proj_total = project.total_frames().max(1);
    if use_in_out {
        let start = project.settings.in_frame.unwrap_or(0);
        let end = project
            .settings
            .out_frame
            .unwrap_or(proj_total)
            .max(start + 1);
        (start, end)
    } else {
        (0, proj_total)
    }
}

pub fn preflight_check(project: &CinetyrProject, opts: &ExportOptions) -> PreflightReport {
    let mut errors = Vec::new();
    let mut warnings = Vec::new();
    let (range_start, range_end) = resolve_range(project, opts.use_in_out_range);
    let total_frames = range_end.saturating_sub(range_start);

    if total_frames == 0 {
        errors.push("Export range contains 0 frames.".to_string());
    }
    if opts.width == 0 || opts.height == 0 {
        errors.push("Output resolution must be greater than zero.".to_string());
    } else if opts.preset.requires_even_dimensions()
        && (opts.width % 2 != 0 || opts.height % 2 != 0)
    {
        errors.push(format!(
            "Selected codec requires even dimensions, got {}x{}.",
            opts.width, opts.height
        ));
    }

    let out_path = Path::new(&opts.output_path);
    if let Some(parent) = out_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            errors.push(format!(
                "Output directory does not exist: {}",
                parent.display()
            ));
        }
    }

    let used_assets: HashSet<&str> = project
        .clips
        .iter()
        .filter(|c| c.start_frame < range_end && c.start_frame + c.duration_frames > range_start)
        .map(|c| c.asset_id.as_str())
        .collect();

    for asset in &project.assets {
        if !used_assets.contains(asset.id()) {
            continue;
        }
        match asset {
            MediaAsset::ImageSequence {
                name,
                frame_files,
                missing_frames,
                ..
            } => {
                if !missing_frames.is_empty() {
                    warnings.push(format!(
                        "Sequence '{}' has {} missing frame(s) (handled per clip policy).",
                        name,
                        missing_frames.len()
                    ));
                }
                for f in frame_files {
                    if !Path::new(&f.path).exists() {
                        errors.push(format!("Missing PNG file: {}", f.path));
                        break;
                    }
                }
            }
            MediaAsset::StaticImage { file_path, .. } => {
                if !Path::new(file_path).exists() {
                    errors.push(format!("Missing static PNG: {file_path}"));
                }
            }
            MediaAsset::AudioFile { file_path, .. } => {
                if !opts.omit_audio && !Path::new(file_path).exists() {
                    errors.push(format!("Missing audio file: {file_path}"));
                }
            }
        }
    }

    PreflightReport {
        ok: errors.is_empty(),
        errors,
        warnings,
        range_start,
        range_end,
        total_frames,
    }
}

fn escape_ffconcat_path(path: &str) -> String {
    path.replace('\'', "'\\''")
}

fn escape_filter_path(path: &str) -> String {
    path.replace('\\', "\\\\")
        .replace(':', "\\:")
        .replace('\'', "\\'")
        .replace('[', "\\[")
        .replace(']', "\\]")
}

fn parse_hex_color_ffmpeg(hex: &str) -> String {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 && clean.chars().all(|c| c.is_ascii_hexdigit()) {
        format!("0x{clean}")
    } else {
        "0x000000".to_string()
    }
}

fn ensure_transparent_png(temp_dir: &Path, width: u32, height: u32) -> Result<PathBuf> {
    let path = temp_dir.join(format!("transparent_{width}x{height}.png"));
    if !path.exists() {
        let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_pixel(width.max(1), height.max(1), Rgba([0, 0, 0, 0]));
        img.save(&path)?;
    }
    Ok(path)
}

fn write_sequence_concat(
    temp_dir: &Path,
    clip: &Clip,
    asset: &MediaAsset,
    project_fps: u32,
    range_offset: u64,
) -> Result<(PathBuf, u64)> {
    let MediaAsset::ImageSequence {
        start_index,
        end_index,
        frame_files,
        missing_policy,
        interpreted_fps,
        width,
        height,
        ..
    } = asset
    else {
        return Err(CinetyrError::Validation(
            "Expected ImageSequence asset".to_string(),
        ));
    };

    let by_index: HashMap<u64, &str> = frame_files
        .iter()
        .map(|f| (f.index, f.path.as_str()))
        .collect();

    let mut expanded: Vec<String> = Vec::new();
    match missing_policy {
        MissingFramePolicy::Skip => {
            for f in frame_files {
                expanded.push(f.path.clone());
            }
        }
        MissingFramePolicy::HoldPrevious => {
            let mut last_valid: Option<String> = frame_files.first().map(|f| f.path.clone());
            for idx in *start_index..=*end_index {
                if let Some(p) = by_index.get(&idx) {
                    last_valid = Some((*p).to_string());
                    expanded.push((*p).to_string());
                } else if let Some(ref prev) = last_valid {
                    expanded.push(prev.clone());
                }
            }
        }
        MissingFramePolicy::Transparent => {
            let blank = ensure_transparent_png(temp_dir, *width, *height)?
                .to_string_lossy()
                .to_string();
            for idx in *start_index..=*end_index {
                if let Some(p) = by_index.get(&idx) {
                    expanded.push((*p).to_string());
                } else {
                    expanded.push(blank.clone());
                }
            }
        }
    }

    if expanded.is_empty() {
        return Err(CinetyrError::Validation(
            "Sequence contains no valid frames".to_string(),
        ));
    }

    let src_fps = if *interpreted_fps > 0.0 {
        *interpreted_fps
    } else {
        project_fps.max(1) as f64
    };
    let proj_fps = project_fps.max(1) as f64;
    let src_dur = 1.0 / src_fps;

    let trim_start = clip.trim_start_frames + range_offset;
    let src_start = ((trim_start as f64 / proj_fps) * src_fps).floor() as usize;
    let out_frames = clip.duration_frames.saturating_sub(range_offset).max(1);
    let src_needed = ((out_frames as f64 / proj_fps) * src_fps).ceil().max(1.0) as usize;

    let mut chosen: Vec<&str> = Vec::with_capacity(src_needed);
    for i in 0..src_needed {
        let idx = (src_start + i).min(expanded.len() - 1);
        chosen.push(expanded[idx].as_str());
    }

    let manifest_path = temp_dir.join(format!("seq_{}_{}.ffconcat", clip.id, Uuid::new_v4().simple()));
    let mut file = File::create(&manifest_path)?;
    writeln!(file, "ffconcat version 1.0")?;
    for p in &chosen {
        writeln!(file, "file '{}'", escape_ffconcat_path(p))?;
        writeln!(file, "duration {src_dur:.9}")?;
    }
    // Repeat final frame without duration so FFmpeg concat demuxer emits its full duration.
    if let Some(last) = chosen.last() {
        writeln!(file, "file '{}'", escape_ffconcat_path(last))?;
    }
    Ok((manifest_path, out_frames))
}

fn build_color_filter(clip: &Clip) -> Option<String> {
    let cg = &clip.color_grade;
    if cg.is_neutral() {
        return None;
    }
    let mut filters = Vec::new();
    let exposure_bright = cg.exposure_ev * 0.12;
    let bright = (cg.brightness + exposure_bright).clamp(-1.0, 1.0);
    let contrast = cg.contrast.clamp(0.0, 4.0);
    let saturation = cg.saturation.clamp(0.0, 4.0);
    let gamma = cg.gamma.clamp(0.1, 10.0);

    if bright.abs() > 1e-4
        || (contrast - 1.0).abs() > 1e-4
        || (saturation - 1.0).abs() > 1e-4
        || (gamma - 1.0).abs() > 1e-4
    {
        filters.push(format!(
            "eq=brightness={bright:.4}:contrast={contrast:.4}:saturation={saturation:.4}:gamma={gamma:.4}"
        ));
    }

    let rs = (cg.shadows[0] + cg.temperature * 0.12).clamp(-1.0, 1.0);
    let gs = (cg.shadows[1] - cg.tint * 0.10).clamp(-1.0, 1.0);
    let bs = (cg.shadows[2] - cg.temperature * 0.12).clamp(-1.0, 1.0);
    let rm = (cg.midtones[0] + cg.temperature * 0.15).clamp(-1.0, 1.0);
    let gm = (cg.midtones[1] - cg.tint * 0.12).clamp(-1.0, 1.0);
    let bm = (cg.midtones[2] - cg.temperature * 0.15).clamp(-1.0, 1.0);
    let rh = (cg.highlights[0] + cg.temperature * 0.10).clamp(-1.0, 1.0);
    let gh = (cg.highlights[1] - cg.tint * 0.08).clamp(-1.0, 1.0);
    let bh = (cg.highlights[2] - cg.temperature * 0.10).clamp(-1.0, 1.0);

    if [rs, gs, bs, rm, gm, bm, rh, gh, bh]
        .iter()
        .any(|v| v.abs() > 1e-4)
    {
        filters.push(format!(
            "colorbalance=rs={rs:.4}:gs={gs:.4}:bs={bs:.4}:rm={rm:.4}:gm={gm:.4}:bm={bm:.4}:rh={rh:.4}:gh={gh:.4}:bh={bh:.4}"
        ));
    }

    if filters.is_empty() {
        None
    } else {
        Some(filters.join(","))
    }
}

fn db_to_linear(db: f32) -> f32 {
    if db <= -60.0 {
        0.0
    } else {
        10.0f32.powf(db / 20.0)
    }
}

pub fn build_ffmpeg_job(project: &CinetyrProject, opts: &ExportOptions) -> Result<ExportJob> {
    let report = preflight_check(project, opts);
    if !report.ok {
        return Err(CinetyrError::Validation(report.errors.join(" | ")));
    }

    let temp_dir = std::env::temp_dir().join(format!("cinetyr_export_{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&temp_dir)?;

    let out_fps = opts.fps.max(1);
    let out_w = opts.width;
    let out_h = opts.height;
    let range_start = report.range_start;
    let range_end = report.range_end;
    let total_frames = report.total_frames;
    let total_secs = total_frames as f64 / out_fps as f64;
    let supports_alpha = opts.preset.supports_alpha();

    let mut args: Vec<String> = vec!["-y".into(), "-nostats".into(), "-progress".into(), "pipe:1".into()];
    let mut filter_parts: Vec<String> = Vec::new();
    let mut input_idx: usize = 0;

    // Collect active video clips sorted by track z_index then start_frame.
    let video_tracks: HashMap<&str, (i32, bool)> = project
        .tracks
        .iter()
        .filter(|t| t.kind == TrackKind::Video)
        .map(|t| (t.id.as_str(), (t.z_index, t.visible)))
        .collect();

    let mut video_clips: Vec<(&Clip, i32)> = project
        .clips
        .iter()
        .filter_map(|c| {
            let (z, visible) = video_tracks.get(c.track_id.as_str()).copied()?;
            if !visible {
                return None;
            }
            if c.start_frame >= range_end || c.start_frame + c.duration_frames <= range_start {
                return None;
            }
            Some((c, z))
        })
        .collect();
    video_clips.sort_by_key(|(c, z)| (*z, c.start_frame));

    // Base canvas stream [base].
    if supports_alpha {
        filter_parts.push(format!(
            "color=c=black@0.0:s={out_w}x{out_h}:r={out_fps}:d={total_secs:.6},format=rgba[base]"
        ));
    } else {
        let hex = parse_hex_color_ffmpeg(&opts.background_color);
        filter_parts.push(format!(
            "color=c={hex}:s={out_w}x{out_h}:r={out_fps}:d={total_secs:.6},format=rgba[base]"
        ));
    }

    let mut current_label = "base".to_string();

    for (clip_num, (clip, _)) in video_clips.iter().enumerate() {
        let Some(asset) = project.asset_by_id(&clip.asset_id) else {
            continue;
        };
        let clip_range_offset = range_start.saturating_sub(clip.start_frame);
        let rel_start_frame = clip.start_frame.saturating_sub(range_start);
        let rel_start_sec = rel_start_frame as f64 / out_fps as f64;
        let visible_dur_frames = (clip.start_frame + clip.duration_frames)
            .min(range_end)
            .saturating_sub(clip.start_frame.max(range_start))
            .max(1);
        let visible_dur_sec = visible_dur_frames as f64 / out_fps as f64;

        let idx = input_idx;
        input_idx += 1;

        match asset {
            MediaAsset::ImageSequence { .. } => {
                let (concat_path, _) = write_sequence_concat(
                    &temp_dir,
                    clip,
                    asset,
                    project.settings.fps,
                    clip_range_offset,
                )?;
                args.extend([
                    "-f".into(),
                    "concat".into(),
                    "-safe".into(),
                    "0".into(),
                    "-i".into(),
                    concat_path.to_string_lossy().to_string(),
                ]);
            }
            MediaAsset::StaticImage { file_path, .. } => {
                args.extend([
                    "-loop".into(),
                    "1".into(),
                    "-framerate".into(),
                    out_fps.to_string(),
                    "-t".into(),
                    format!("{visible_dur_sec:.6}"),
                    "-i".into(),
                    file_path.clone(),
                ]);
            }
            MediaAsset::AudioFile { .. } => continue,
        }

        let mut chain: Vec<String> = vec![format!("fps={out_fps}"), "format=rgba".into()];

        match clip.fit_mode {
            FitMode::Contain => {
                chain.push(format!(
                    "scale=w='trunc({out_w}*min(1\\,min({out_w}/iw\\,{out_h}/ih))*1)':h='trunc({out_h}*min(1\\,min({out_w}/iw\\,{out_h}/ih))*1)':force_original_aspect_ratio=decrease"
                ));
                // Simpler reliable contain scaling
                chain.pop();
                chain.push(format!(
                    "scale={out_w}:{out_h}:force_original_aspect_ratio=decrease"
                ));
                chain.push(format!(
                    "pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:color=black@0.0"
                ));
            }
            FitMode::Cover => {
                chain.push(format!(
                    "scale={out_w}:{out_h}:force_original_aspect_ratio=increase"
                ));
                chain.push(format!("crop={out_w}:{out_h}"));
            }
            FitMode::Original => {
                chain.push(format!(
                    "pad=max(iw\\,{out_w}):max(ih\\,{out_h}):(ow-iw)/2:(oh-ih)/2:color=black@0.0"
                ));
                chain.push(format!("crop={out_w}:{out_h}:(iw-{out_w})/2:(ih-{out_h})/2"));
            }
        }

        // Scale/Rotate/Translate transform if non-default.
        let tf = &clip.transform;
        if (tf.scale_x - 1.0).abs() > 1e-3 || (tf.scale_y - 1.0).abs() > 1e-3 {
            let sx = tf.scale_x.clamp(0.05, 8.0);
            let sy = tf.scale_y.clamp(0.05, 8.0);
            chain.push(format!("scale=trunc(iw*{sx:.4}/2)*2:trunc(ih*{sy:.4}/2)*2"));
            chain.push(format!(
                "pad=max(iw\\,{out_w}):max(ih\\,{out_h}):(ow-iw)/2:(oh-ih)/2:color=black@0.0"
            ));
            chain.push(format!("crop={out_w}:{out_h}:(iw-{out_w})/2:(ih-{out_h})/2"));
        }
        if tf.rotation_deg.abs() > 0.05 {
            let rad = tf.rotation_deg.to_radians();
            chain.push(format!(
                "rotate={rad:.6}:ow={out_w}:oh={out_h}:fillcolor=black@0.0"
            ));
        }

        if let Some(color_f) = build_color_filter(clip) {
            chain.push(color_f);
        }

        // Opacity & alpha fades.
        if (clip.opacity - 1.0).abs() > 1e-3 {
            let op = clip.opacity.clamp(0.0, 1.0);
            chain.push(format!("colorchannelmixer=aa={op:.4}"));
        }
        if clip.fade_in_frames > 0 && clip_range_offset < clip.fade_in_frames {
            let fade_d = (clip.fade_in_frames as f64) / out_fps as f64;
            chain.push(format!("fade=t=in:st=0:d={fade_d:.6}:alpha=1"));
        }
        if clip.fade_out_frames > 0 {
            let clip_total_dur = clip.duration_frames as f64 / out_fps as f64;
            let fade_d = (clip.fade_out_frames as f64) / out_fps as f64;
            let st = (clip_total_dur - fade_d - (clip_range_offset as f64 / out_fps as f64)).max(0.0);
            chain.push(format!("fade=t=out:st={st:.6}:d={fade_d:.6}:alpha=1"));
        }

        chain.push(format!("trim=duration={visible_dur_sec:.6}"));
        chain.push(format!("setpts=PTS-STARTPTS+{rel_start_sec:.6}/TB"));

        let clip_lbl = format!("c{clip_num}");
        let next_lbl = format!("v{clip_num}");
        filter_parts.push(format!("[{idx}:v]{}[{clip_lbl}]", chain.join(",")));

        let ox = tf.x.round() as i32;
        let oy = tf.y.round() as i32;

        if clip.blend_mode == BlendMode::Normal {
            filter_parts.push(format!(
                "[{current_label}][{clip_lbl}]overlay=x={ox}:y={oy}:eof_action=pass:format=auto[{next_lbl}]"
            ));
        } else {
            let mode_name = match clip.blend_mode {
                BlendMode::Multiply => "multiply",
                BlendMode::Screen => "screen",
                BlendMode::Add => "addition",
                BlendMode::Overlay => "overlay",
                BlendMode::Normal => "normal",
            };
            // Preserve base alpha outside the clip window using enable expression.
            let end_sec = rel_start_sec + visible_dur_sec;
            filter_parts.push(format!(
                "[{current_label}][{clip_lbl}]blend=all_mode={mode_name}:enable='between(t,{rel_start_sec:.6},{end_sec:.6})'[{next_lbl}]"
            ));
        }

        current_label = next_lbl;
    }

    // Subtitles handling.
    let active_subs: Vec<_> = project
        .subtitles
        .iter()
        .filter(|s| {
            let vis = project
                .tracks
                .iter()
                .find(|t| t.id == s.track_id)
                .map(|t| t.visible)
                .unwrap_or(true);
            vis && s.start_frame < range_end && s.end_frame > range_start
        })
        .cloned()
        .collect();

    let mut soft_srt_input_idx: Option<usize> = None;
    if !active_subs.is_empty() && opts.subtitle_mode != SubtitleMode::None {
        let shifted: Vec<_> = active_subs
            .into_iter()
            .map(|mut s| {
                s.start_frame = s.start_frame.saturating_sub(range_start);
                s.end_frame = s.end_frame.min(range_end).saturating_sub(range_start).max(s.start_frame + 1);
                s
            })
            .collect();
        let srt_path = temp_dir.join("subtitles.srt");
        fs::write(&srt_path, serialize_srt(&shifted, out_fps))?;

        match opts.subtitle_mode {
            SubtitleMode::BurnIn => {
                let escaped = escape_filter_path(&srt_path.to_string_lossy());
                let sub_lbl = "vsub".to_string();
                filter_parts.push(format!(
                    "[{current_label}]subtitles='{escaped}':force_style='FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=1,Outline=2,Alignment=2,MarginV=28'[{sub_lbl}]"
                ));
                current_label = sub_lbl;
            }
            SubtitleMode::Soft => {
                soft_srt_input_idx = Some(input_idx);
                input_idx += 1;
                args.extend(["-i".into(), srt_path.to_string_lossy().to_string()]);
            }
            SubtitleMode::None => {}
        }
    }

    // Audio mix graph.
    let any_solo = project
        .tracks
        .iter()
        .any(|t| t.kind == TrackKind::Audio && t.solo);
    let audio_tracks: HashMap<&str, (&bool, &bool, f32, f32)> = project
        .tracks
        .iter()
        .filter(|t| t.kind == TrackKind::Audio)
        .map(|t| (t.id.as_str(), (&t.muted, &t.solo, t.gain_db, t.pan)))
        .collect();

    let mut audio_labels: Vec<String> = Vec::new();
    if !opts.omit_audio {
        for (a_num, clip) in project.clips.iter().enumerate() {
            let Some((&muted, &solo, t_gain, t_pan)) = audio_tracks.get(clip.track_id.as_str()).copied() else {
                continue;
            };
            if muted || (any_solo && !solo) {
                continue;
            }
            if clip.start_frame >= range_end || clip.start_frame + clip.duration_frames <= range_start {
                continue;
            }
            let Some(MediaAsset::AudioFile { file_path, .. }) = project.asset_by_id(&clip.asset_id) else {
                continue;
            };

            let idx = input_idx;
            input_idx += 1;
            args.extend(["-i".into(), file_path.clone()]);

            let clip_range_offset = range_start.saturating_sub(clip.start_frame);
            let rel_start_frame = clip.start_frame.saturating_sub(range_start);
            let trim_start_sec = (clip.trim_start_frames + clip_range_offset) as f64 / project.settings.fps.max(1) as f64;
            let visible_dur_frames = (clip.start_frame + clip.duration_frames)
                .min(range_end)
                .saturating_sub(clip.start_frame.max(range_start))
                .max(1);
            let visible_dur_sec = visible_dur_frames as f64 / out_fps as f64;
            let delay_ms = ((rel_start_frame as f64 / out_fps as f64) * 1000.0).round() as u64;
            let linear_vol = db_to_linear(clip.gain_db + t_gain);
            let pan = (clip.pan + t_pan).clamp(-1.0, 1.0);
            let left_g = (1.0 - pan).clamp(0.0, 1.0);
            let right_g = (1.0 + pan).clamp(0.0, 1.0);

            let mut achain = vec![
                "aresample=48000".into(),
                "aformat=sample_fmts=fltp:channel_layouts=stereo".into(),
                format!("atrim=start={trim_start_sec:.6}:duration={visible_dur_sec:.6}"),
                "asetpts=PTS-STARTPTS".into(),
                format!("volume={linear_vol:.5}"),
                format!("pan=stereo|c0={left_g:.3}*c0|c1={right_g:.3}*c1"),
            ];
            if clip.fade_in_frames > 0 && clip_range_offset < clip.fade_in_frames {
                let d = clip.fade_in_frames as f64 / out_fps as f64;
                achain.push(format!("afade=t=in:st=0:d={d:.6}"));
            }
            if clip.fade_out_frames > 0 {
                let clip_dur = clip.duration_frames as f64 / out_fps as f64;
                let d = clip.fade_out_frames as f64 / out_fps as f64;
                let st = (clip_dur - d - (clip_range_offset as f64 / out_fps as f64)).max(0.0);
                achain.push(format!("afade=t=out:st={st:.6}:d={d:.6}"));
            }
            if delay_ms > 0 {
                achain.push(format!("adelay={delay_ms}|{delay_ms}"));
            }

            let albl = format!("a{a_num}");
            filter_parts.push(format!("[{idx}:a]{}[{albl}]", achain.join(",")));
            audio_labels.push(albl);
        }
    }

    let final_audio_label = if audio_labels.is_empty() {
        None
    } else if audio_labels.len() == 1 && opts.loudnorm_lufs.is_none() {
        Some(audio_labels[0].clone())
    } else {
        let inputs = audio_labels
            .iter()
            .map(|l| format!("[{l}]"))
            .collect::<String>();
        let mut mix = format!(
            "{inputs}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,aresample=48000",
            audio_labels.len()
        );
        if let Some(target_lufs) = opts.loudnorm_lufs {
            mix.push_str(&format!(",loudnorm=I={target_lufs:.1}:TP=-1.5:LRA=11"));
        }
        filter_parts.push(format!("{mix}[aout]"));
        Some("aout".to_string())
    };

    // Convert pixel format at the end of the video graph.
    let target_pix_fmt = match opts.preset {
        ExportPreset::WebH264Mp4
        | ExportPreset::HighCompressionH265
        | ExportPreset::DivyrCinematicMp4 => "yuv420p",
        ExportPreset::WebAlphaVp9Webm => "yuva420p",
        ExportPreset::MasterProRes4444Mov => "yuva444p10le",
    };
    filter_parts.push(format!("[{current_label}]format={target_pix_fmt}[vout]"));

    args.extend(["-filter_complex".into(), filter_parts.join(";")]);
    args.extend(["-map".into(), "[vout]".into()]);
    if let Some(ref albl) = final_audio_label {
        args.extend(["-map".into(), format!("[{albl}]")]);
    }
    if let Some(sub_idx) = soft_srt_input_idx {
        args.extend(["-map".into(), format!("{sub_idx}:0")]);
    }

    // Video codec arguments.
    match opts.preset {
        ExportPreset::WebH264Mp4 | ExportPreset::DivyrCinematicMp4 => {
            let speed = match opts.speed_preset {
                SpeedPreset::Fast => "veryfast",
                SpeedPreset::Balanced => "medium",
                SpeedPreset::MaxCompression => "slow",
            };
            args.extend(["-c:v".into(), "libx264".into(), "-preset".into(), speed.into()]);
            match opts.rate_control {
                RateControl::Crf(v) => args.extend(["-crf".into(), v.clamp(0, 51).to_string()]),
                RateControl::BitrateMbps(mbps) => {
                    args.extend(["-b:v".into(), format!("{:.2}M", mbps.max(0.2))])
                }
            }
            if opts.preset == ExportPreset::DivyrCinematicMp4 {
                args.extend(["-tune".into(), "animation".into(), "-profile:v".into(), "high".into()]);
            }
            args.extend(["-movflags".into(), "+faststart".into()]);
        }
        ExportPreset::HighCompressionH265 => {
            let speed = match opts.speed_preset {
                SpeedPreset::Fast => "veryfast",
                SpeedPreset::Balanced => "medium",
                SpeedPreset::MaxCompression => "slow",
            };
            args.extend(["-c:v".into(), "libx265".into(), "-preset".into(), speed.into()]);
            match opts.rate_control {
                RateControl::Crf(v) => args.extend(["-crf".into(), v.clamp(0, 51).to_string()]),
                RateControl::BitrateMbps(mbps) => {
                    args.extend(["-b:v".into(), format!("{:.2}M", mbps.max(0.2))])
                }
            }
            args.extend(["-tag:v".into(), "hvc1".into(), "-movflags".into(), "+faststart".into()]);
        }
        ExportPreset::WebAlphaVp9Webm => {
            args.extend([
                "-c:v".into(),
                "libvpx-vp9".into(),
                "-auto-alt-ref".into(),
                "0".into(),
            ]);
            match opts.rate_control {
                RateControl::Crf(v) => {
                    args.extend(["-crf".into(), v.clamp(0, 63).to_string(), "-b:v".into(), "0".into()])
                }
                RateControl::BitrateMbps(mbps) => {
                    args.extend(["-b:v".into(), format!("{:.2}M", mbps.max(0.2))])
                }
            }
            let cpu = match opts.speed_preset {
                SpeedPreset::Fast => "4",
                SpeedPreset::Balanced => "2",
                SpeedPreset::MaxCompression => "1",
            };
            args.extend(["-cpu-used".into(), cpu.into()]);
        }
        ExportPreset::MasterProRes4444Mov => {
            args.extend([
                "-c:v".into(),
                "prores_ks".into(),
                "-profile:v".into(),
                "4444".into(),
                "-vendor".into(),
                "apl0".into(),
            ]);
        }
    }

    // Audio codec arguments.
    if final_audio_label.is_some() {
        match opts.preset {
            ExportPreset::WebH264Mp4
            | ExportPreset::HighCompressionH265
            | ExportPreset::DivyrCinematicMp4 => {
                args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "256k".into()]);
            }
            ExportPreset::WebAlphaVp9Webm => {
                args.extend(["-c:a".into(), "libopus".into(), "-b:a".into(), "192k".into()]);
            }
            ExportPreset::MasterProRes4444Mov => {
                args.extend(["-c:a".into(), "pcm_s16le".into()]);
            }
        }
    }

    // Soft subtitle codec.
    if soft_srt_input_idx.is_some() {
        let sub_codec = match opts.preset {
            ExportPreset::WebAlphaVp9Webm => "webvtt",
            _ => "mov_text",
        };
        args.extend(["-c:s".into(), sub_codec.into()]);
    }

    args.extend([
        "-r".into(),
        out_fps.to_string(),
        "-frames:v".into(),
        total_frames.to_string(),
        opts.output_path.clone(),
    ]);

    Ok(ExportJob {
        args,
        temp_dir,
        output_path: PathBuf::from(&opts.output_path),
        total_frames,
        range_start,
        range_end,
    })
}

/// Parses key=value lines emitted by FFmpeg `-progress pipe:1`.
pub fn parse_progress_block(
    kv: &HashMap<String, String>,
    total_frames: u64,
    elapsed_secs: f64,
) -> Option<ExportProgressEvent> {
    let frame: u64 = kv.get("frame")?.trim().parse().ok()?;
    let fps: f32 = kv
        .get("fps")
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0.0);
    let speed = kv
        .get("speed")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "0x".to_string());
    let status = kv
        .get("progress")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|| "continue".to_string());

    let total = total_frames.max(1);
    let percent = ((frame as f64 / total as f64) * 100.0).min(100.0) as f32;
    let remaining = total.saturating_sub(frame);
    let eta_secs = if fps > 0.05 {
        remaining as f64 / fps as f64
    } else if frame > 0 && elapsed_secs > 0.1 {
        (elapsed_secs / frame as f64) * remaining as f64
    } else {
        0.0
    };

    Some(ExportProgressEvent {
        current_frame: frame.min(total),
        total_frames: total,
        percent,
        fps,
        speed,
        elapsed_secs,
        eta_secs,
        status,
    })
}
