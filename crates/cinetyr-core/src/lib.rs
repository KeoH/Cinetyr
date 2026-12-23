pub mod error;
pub mod ffmpeg_plan;
pub mod project;
pub mod scanner;
pub mod srt;
pub mod thumbnail;
pub mod waveform;

pub use error::{CinetyrError, Result};
pub use ffmpeg_plan::{
    build_ffmpeg_job, parse_progress_block, preflight_check, ExportJob, ExportOptions,
    ExportPreset, ExportProgressEvent, PreflightReport, RateControl, SpeedPreset, SubtitleMode,
};
pub use project::{
    new_id, BlendMode, CinetyrProject, Clip, ColorGrade, FitMode, FrameEntry, MediaAsset,
    MissingFramePolicy, ProjectSettings, SubtitleCue, Track, TrackKind, Transform,
};
pub use scanner::{
    refresh_sequence, scan_celari_bundle, scan_media_paths, ProbeSequenceInfo, ScanResult,
};
pub use srt::{parse_srt, serialize_srt};
pub use thumbnail::generate_thumbnail;
pub use waveform::{extract_waveform, AudioProbe};
