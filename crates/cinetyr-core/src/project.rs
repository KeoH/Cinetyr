use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const PROJECT_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CinetyrProject {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub settings: ProjectSettings,
    pub assets: Vec<MediaAsset>,
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    #[serde(default)]
    pub subtitles: Vec<SubtitleCue>,
    pub updated_at: String,
}

impl CinetyrProject {
    pub fn new(name: impl Into<String>, width: u32, height: u32, fps: u32) -> Self {
        let now = current_iso_timestamp();
        let v1_id = new_id("trk");
        let v2_id = new_id("trk");
        let a1_id = new_id("trk");
        let s1_id = new_id("trk");
        Self {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: new_id("prj"),
            name: name.into(),
            settings: ProjectSettings {
                fps: fps.max(1),
                width: width.max(16),
                height: height.max(16),
                background_color: "#000000".to_string(),
                in_frame: None,
                out_frame: None,
                default_static_seconds: 5,
            },
            assets: Vec::new(),
            tracks: vec![
                Track {
                    id: v1_id,
                    name: "Video 1".to_string(),
                    kind: TrackKind::Video,
                    z_index: 0,
                    visible: true,
                    muted: false,
                    solo: false,
                    locked: false,
                    gain_db: 0.0,
                    pan: 0.0,
                },
                Track {
                    id: v2_id,
                    name: "Video 2".to_string(),
                    kind: TrackKind::Video,
                    z_index: 1,
                    visible: true,
                    muted: false,
                    solo: false,
                    locked: false,
                    gain_db: 0.0,
                    pan: 0.0,
                },
                Track {
                    id: a1_id,
                    name: "Audio 1".to_string(),
                    kind: TrackKind::Audio,
                    z_index: 0,
                    visible: true,
                    muted: false,
                    solo: false,
                    locked: false,
                    gain_db: 0.0,
                    pan: 0.0,
                },
                Track {
                    id: s1_id,
                    name: "Subtitles".to_string(),
                    kind: TrackKind::Subtitle,
                    z_index: 100,
                    visible: true,
                    muted: false,
                    solo: false,
                    locked: false,
                    gain_db: 0.0,
                    pan: 0.0,
                },
            ],
            clips: Vec::new(),
            subtitles: Vec::new(),
            updated_at: now,
        }
    }

    pub fn total_frames(&self) -> u64 {
        let clip_end = self
            .clips
            .iter()
            .map(|c| c.start_frame + c.duration_frames)
            .max()
            .unwrap_or(0);
        let sub_end = self.subtitles.iter().map(|s| s.end_frame).max().unwrap_or(0);
        clip_end.max(sub_end)
    }

    pub fn touch(&mut self) {
        self.updated_at = current_iso_timestamp();
    }

    pub fn asset_by_id(&self, id: &str) -> Option<&MediaAsset> {
        self.assets.iter().find(|a| a.id() == id)
    }

    pub fn asset_by_id_mut(&mut self, id: &str) -> Option<&mut MediaAsset> {
        self.assets.iter_mut().find(|a| a.id() == id)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSettings {
    pub fps: u32,
    pub width: u32,
    pub height: u32,
    pub background_color: String,
    pub in_frame: Option<u64>,
    pub out_frame: Option<u64>,
    #[serde(default = "default_static_seconds")]
    pub default_static_seconds: u32,
}

fn default_static_seconds() -> u32 {
    5
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FrameEntry {
    pub index: u64,
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum MissingFramePolicy {
    #[default]
    HoldPrevious,
    Transparent,
    Skip,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MediaAsset {
    #[serde(rename_all = "camelCase")]
    ImageSequence {
        id: String,
        name: String,
        pattern: String,
        source_dir: String,
        width: u32,
        height: u32,
        bit_depth: u8,
        color_type: String,
        has_alpha: bool,
        total_bytes: u64,
        start_index: u64,
        end_index: u64,
        frame_files: Vec<FrameEntry>,
        missing_frames: Vec<u64>,
        missing_policy: MissingFramePolicy,
        interpreted_fps: f64,
        heterogeneous_dimensions: bool,
        warnings: Vec<String>,
        celari_manifest_path: Option<String>,
        thumbnail_path: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    StaticImage {
        id: String,
        name: String,
        file_path: String,
        width: u32,
        height: u32,
        bit_depth: u8,
        color_type: String,
        has_alpha: bool,
        total_bytes: u64,
        warnings: Vec<String>,
        thumbnail_path: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    AudioFile {
        id: String,
        name: String,
        file_path: String,
        duration_secs: f64,
        sample_rate: u32,
        channels: u16,
        total_bytes: u64,
        #[serde(default)]
        waveform_peaks: Vec<f32>,
        celari_manifest_path: Option<String>,
        warnings: Vec<String>,
    },
}

impl MediaAsset {
    pub fn id(&self) -> &str {
        match self {
            MediaAsset::ImageSequence { id, .. }
            | MediaAsset::StaticImage { id, .. }
            | MediaAsset::AudioFile { id, .. } => id,
        }
    }

    pub fn name(&self) -> &str {
        match self {
            MediaAsset::ImageSequence { name, .. }
            | MediaAsset::StaticImage { name, .. }
            | MediaAsset::AudioFile { name, .. } => name,
        }
    }

    pub fn default_duration_frames(&self, project_fps: u32, static_seconds: u32) -> u64 {
        let fps = project_fps.max(1) as f64;
        match self {
            MediaAsset::ImageSequence {
                frame_files,
                missing_frames,
                missing_policy,
                interpreted_fps,
                ..
            } => {
                let count = match missing_policy {
                    MissingFramePolicy::Skip => frame_files.len() as f64,
                    _ => (frame_files.len() + missing_frames.len()) as f64,
                };
                let src_fps = if *interpreted_fps > 0.0 {
                    *interpreted_fps
                } else {
                    fps
                };
                ((count / src_fps) * fps).round().max(1.0) as u64
            }
            MediaAsset::StaticImage { .. } => (project_fps.max(1) as u64) * (static_seconds.max(1) as u64),
            MediaAsset::AudioFile { duration_secs, .. } => {
                (duration_secs * fps).round().max(1.0) as u64
            }
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TrackKind {
    Video,
    Audio,
    Subtitle,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub name: String,
    pub kind: TrackKind,
    pub z_index: i32,
    pub visible: bool,
    pub muted: bool,
    pub solo: bool,
    pub locked: bool,
    #[serde(default)]
    pub gain_db: f32,
    #[serde(default)]
    pub pan: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum FitMode {
    #[default]
    Contain,
    Cover,
    Original,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum BlendMode {
    #[default]
    Normal,
    Multiply,
    Screen,
    Add,
    Overlay,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Transform {
    pub x: f32,
    pub y: f32,
    pub scale_x: f32,
    pub scale_y: f32,
    pub rotation_deg: f32,
}

impl Default for Transform {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            scale_x: 1.0,
            scale_y: 1.0,
            rotation_deg: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColorGrade {
    pub enabled: bool,
    pub exposure_ev: f32,
    pub brightness: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub gamma: f32,
    pub temperature: f32,
    pub tint: f32,
    pub shadows: [f32; 3],
    pub midtones: [f32; 3],
    pub highlights: [f32; 3],
}

impl Default for ColorGrade {
    fn default() -> Self {
        Self {
            enabled: true,
            exposure_ev: 0.0,
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            gamma: 1.0,
            temperature: 0.0,
            tint: 0.0,
            shadows: [0.0, 0.0, 0.0],
            midtones: [0.0, 0.0, 0.0],
            highlights: [0.0, 0.0, 0.0],
        }
    }
}

impl ColorGrade {
    pub fn is_neutral(&self) -> bool {
        if !self.enabled {
            return true;
        }
        const EPS: f32 = 1e-4;
        self.exposure_ev.abs() < EPS
            && self.brightness.abs() < EPS
            && (self.contrast - 1.0).abs() < EPS
            && (self.saturation - 1.0).abs() < EPS
            && (self.gamma - 1.0).abs() < EPS
            && self.temperature.abs() < EPS
            && self.tint.abs() < EPS
            && self.shadows.iter().all(|v| v.abs() < EPS)
            && self.midtones.iter().all(|v| v.abs() < EPS)
            && self.highlights.iter().all(|v| v.abs() < EPS)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: String,
    pub asset_id: String,
    pub track_id: String,
    pub name: String,
    pub start_frame: u64,
    pub duration_frames: u64,
    #[serde(default)]
    pub trim_start_frames: u64,
    #[serde(default)]
    pub trim_end_frames: u64,
    #[serde(default)]
    pub fade_in_frames: u64,
    #[serde(default)]
    pub fade_out_frames: u64,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    #[serde(default)]
    pub fit_mode: FitMode,
    #[serde(default)]
    pub transform: Transform,
    #[serde(default)]
    pub blend_mode: BlendMode,
    #[serde(default)]
    pub color_grade: ColorGrade,
    #[serde(default)]
    pub gain_db: f32,
    #[serde(default)]
    pub pan: f32,
}

fn default_opacity() -> f32 {
    1.0
}

impl Clip {
    pub fn new(
        asset_id: impl Into<String>,
        track_id: impl Into<String>,
        name: impl Into<String>,
        start_frame: u64,
        duration_frames: u64,
    ) -> Self {
        Self {
            id: new_id("clp"),
            asset_id: asset_id.into(),
            track_id: track_id.into(),
            name: name.into(),
            start_frame,
            duration_frames: duration_frames.max(1),
            trim_start_frames: 0,
            trim_end_frames: 0,
            fade_in_frames: 0,
            fade_out_frames: 0,
            opacity: 1.0,
            fit_mode: FitMode::Contain,
            transform: Transform::default(),
            blend_mode: BlendMode::Normal,
            color_grade: ColorGrade::default(),
            gain_db: 0.0,
            pan: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleCue {
    pub id: String,
    pub track_id: String,
    pub start_frame: u64,
    pub end_frame: u64,
    pub text: String,
}

pub fn new_id(prefix: &str) -> String {
    let raw = Uuid::new_v4().simple().to_string();
    format!("{prefix}_{}", &raw[..12])
}

pub fn current_iso_timestamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}
