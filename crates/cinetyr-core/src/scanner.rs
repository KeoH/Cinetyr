use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{CinetyrError, Result};
use crate::project::{new_id, FrameEntry, MediaAsset, MissingFramePolicy};
use crate::waveform::probe_audio_metadata;

const PNG_SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
const AUDIO_EXTENSIONS: &[&str] = &["wav", "mp3", "ogg", "flac"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeSequenceInfo {
    pub target_file: String,
    pub pattern: String,
    pub frame_count: usize,
    pub start_index: u64,
    pub end_index: u64,
    pub source_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub assets: Vec<MediaAsset>,
    pub warnings: Vec<String>,
    pub sequence_probes: Vec<ProbeSequenceInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct PngHeader {
    width: u32,
    height: u32,
    bit_depth: u8,
    color_type_code: u8,
    color_type: String,
    has_alpha: bool,
}

/// Inspects only the PNG signature, IHDR chunk, and scans chunk headers for tRNS (no pixel decode).
fn read_png_header(path: &Path) -> Result<PngHeader> {
    let mut file = File::open(path).map_err(|e| CinetyrError::InvalidPng {
        path: path.display().to_string(),
        reason: e.to_string(),
    })?;

    let mut sig = [0u8; 8];
    file.read_exact(&mut sig)
        .map_err(|e| CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: format!("truncated signature: {e}"),
        })?;
    if sig != PNG_SIGNATURE {
        return Err(CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: "invalid PNG binary signature".to_string(),
        });
    }

    let mut len_buf = [0u8; 4];
    let mut type_buf = [0u8; 4];
    file.read_exact(&mut len_buf)
        .map_err(|e| CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: format!("missing IHDR length: {e}"),
        })?;
    file.read_exact(&mut type_buf)
        .map_err(|e| CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: format!("missing IHDR type: {e}"),
        })?;

    let ihdr_len = u32::from_be_bytes(len_buf);
    if &type_buf != b"IHDR" || ihdr_len < 13 {
        return Err(CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: "first chunk is not a valid IHDR".to_string(),
        });
    }

    let mut ihdr = [0u8; 13];
    file.read_exact(&mut ihdr)
        .map_err(|e| CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: format!("truncated IHDR payload: {e}"),
        })?;

    let width = u32::from_be_bytes([ihdr[0], ihdr[1], ihdr[2], ihdr[3]]);
    let height = u32::from_be_bytes([ihdr[4], ihdr[5], ihdr[6], ihdr[7]]);
    let bit_depth = ihdr[8];
    let color_type_code = ihdr[9];

    if width == 0 || height == 0 {
        return Err(CinetyrError::InvalidPng {
            path: path.display().to_string(),
            reason: "zero image dimensions".to_string(),
        });
    }

    let (color_type, mut has_alpha) = match color_type_code {
        0 => ("Grayscale".to_string(), false),
        2 => ("RGB".to_string(), false),
        3 => ("Indexed".to_string(), false),
        4 => ("Grayscale+Alpha".to_string(), true),
        6 => ("RGBA".to_string(), true),
        other => (format!("Unknown({other})"), false),
    };

    // For RGB, Grayscale, or Indexed, quickly check for a tRNS chunk before IDAT.
    if !has_alpha {
        use std::io::{Seek, SeekFrom};
        let extra = (ihdr_len as i64) - 13 + 4; // remaining IHDR + CRC
        if file.seek(SeekFrom::Current(extra)).is_ok() {
            for _ in 0..32 {
                if file.read_exact(&mut len_buf).is_err() || file.read_exact(&mut type_buf).is_err()
                {
                    break;
                }
                if &type_buf == b"tRNS" {
                    has_alpha = true;
                    break;
                }
                if &type_buf == b"IDAT" || &type_buf == b"IEND" {
                    break;
                }
                let clen = u32::from_be_bytes(len_buf) as i64 + 4;
                if file.seek(SeekFrom::Current(clen)).is_err() {
                    break;
                }
            }
        }
    }

    Ok(PngHeader {
        width,
        height,
        bit_depth,
        color_type_code,
        color_type,
        has_alpha,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
struct SeqKey {
    dir: PathBuf,
    prefix: String,
    separator: String,
    pad_width: usize, // 0 if unpadded
}

#[derive(Debug, Clone)]
struct ParsedFrameName {
    key: SeqKey,
    index: u64,
    digits: String,
}

fn parse_sequence_filename(path: &Path) -> Option<ParsedFrameName> {
    let ext = path.extension()?.to_str()?;
    if !ext.eq_ignore_ascii_case("png") {
        return None;
    }
    let stem = path.file_stem()?.to_str()?;
    let bytes = stem.as_bytes();
    let mut digit_start = bytes.len();
    while digit_start > 0 && bytes[digit_start - 1].is_ascii_digit() {
        digit_start -= 1;
    }
    if digit_start == bytes.len() || digit_start == 0 {
        return None;
    }
    let digits = &stem[digit_start..];
    let index = digits.parse::<u64>().ok()?;
    let raw_prefix = &stem[..digit_start];
    let (prefix, separator) = if let Some(last) = raw_prefix.chars().last() {
        if last == '_' || last == '-' || last == '.' {
            (&raw_prefix[..raw_prefix.len() - 1], last.to_string())
        } else {
            (raw_prefix, String::new())
        }
    } else {
        return None;
    };
    if prefix.is_empty() {
        return None;
    }
    // Zero-padded detection: if digits starts with '0' and length > 1, group by width.
    let pad_width = if digits.len() > 1 && digits.starts_with('0') {
        digits.len()
    } else {
        0
    };
    let dir = path.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();
    Some(ParsedFrameName {
        key: SeqKey {
            dir,
            prefix: prefix.to_string(),
            separator,
            pad_width,
        },
        index,
        digits: digits.to_string(),
    })
}

fn format_pattern(key: &SeqKey, max_digits: usize, use_padding: bool) -> String {
    if use_padding && max_digits > 0 {
        format!("{}{}%0{}d.png", key.prefix, key.separator, max_digits)
    } else {
        format!("{}{}%d.png", key.prefix, key.separator)
    }
}

/// Checks if a filename has the same sequence prefix & separator as `target`.
fn group_key_loose(key: &SeqKey) -> (PathBuf, String, String) {
    (
        key.dir.clone(),
        key.prefix.clone(),
        key.separator.clone(),
    )
}

fn build_sequence_asset(
    prefix: &str,
    separator: &str,
    dir: &Path,
    mut entries: Vec<(u64, String, PathBuf)>,
    default_fps: u32,
    celari_manifest_path: Option<String>,
    warnings_out: &mut Vec<String>,
) -> Option<MediaAsset> {
    entries.sort_by_key(|(idx, _, _)| *idx);

    let mut frame_files = Vec::with_capacity(entries.len());
    let mut local_warnings = Vec::new();
    let mut base_header: Option<PngHeader> = None;
    let mut heterogeneous = false;
    let mut total_bytes = 0u64;
    let mut any_alpha = false;
    let mut max_pad = 0usize;
    let mut padded_seen = false;
    let mut seen_indices = HashSet::new();

    for (idx, digits, path) in entries {
        if !seen_indices.insert(idx) {
            continue;
        }
        if digits.len() > 1 && digits.starts_with('0') {
            padded_seen = true;
        }
        if digits.len() > max_pad {
            max_pad = digits.len();
        }
        let meta = match fs::metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                let msg = format!("Unreadable PNG {}: {}", path.display(), e);
                local_warnings.push(msg.clone());
                warnings_out.push(msg);
                continue;
            }
        };
        let header = match read_png_header(&path) {
            Ok(h) => h,
            Err(e) => {
                let msg = e.to_string();
                local_warnings.push(msg.clone());
                warnings_out.push(msg);
                continue;
            }
        };
        if let Some(ref base) = base_header {
            if base.width != header.width || base.height != header.height {
                heterogeneous = true;
            }
        } else {
            base_header = Some(header.clone());
        }
        if header.has_alpha {
            any_alpha = true;
        }
        let size = meta.len();
        total_bytes += size;
        frame_files.push(FrameEntry {
            index: idx,
            path: path.to_string_lossy().to_string(),
            width: header.width,
            height: header.height,
            size_bytes: size,
        });
    }

    let base = base_header?;
    if frame_files.is_empty() {
        return None;
    }

    let start_index = frame_files.first().map(|f| f.index).unwrap_or(0);
    let end_index = frame_files.last().map(|f| f.index).unwrap_or(0);
    let present: HashSet<u64> = frame_files.iter().map(|f| f.index).collect();
    let mut missing_frames = Vec::new();
    // Cap gap scanning to avoid pathological allocations on huge sparse indices.
    if end_index.saturating_sub(start_index) <= 200_000 {
        for i in start_index..=end_index {
            if !present.contains(&i) {
                missing_frames.push(i);
            }
        }
    }

    if !missing_frames.is_empty() {
        local_warnings.push(format!("{} missing frame(s) detected", missing_frames.len()));
    }
    if heterogeneous {
        local_warnings.push("Frames have heterogeneous dimensions".to_string());
    }

    let seq_key = SeqKey {
        dir: dir.to_path_buf(),
        prefix: prefix.to_string(),
        separator: separator.to_string(),
        pad_width: if padded_seen { max_pad } else { 0 },
    };
    let pattern = format_pattern(&seq_key, max_pad, padded_seen);
    let _ = base.color_type_code;

    Some(MediaAsset::ImageSequence {
        id: new_id("ast"),
        name: prefix.to_string(),
        pattern,
        source_dir: dir.to_string_lossy().to_string(),
        width: base.width,
        height: base.height,
        bit_depth: base.bit_depth,
        color_type: base.color_type,
        has_alpha: any_alpha,
        total_bytes,
        start_index,
        end_index,
        frame_files,
        missing_frames,
        missing_policy: MissingFramePolicy::HoldPrevious,
        interpreted_fps: default_fps.max(1) as f64,
        heterogeneous_dimensions: heterogeneous,
        warnings: local_warnings,
        celari_manifest_path,
        thumbnail_path: None,
    })
}

fn build_static_asset(path: &Path, warnings_out: &mut Vec<String>) -> Option<MediaAsset> {
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) => {
            warnings_out.push(format!("Unreadable PNG {}: {}", path.display(), e));
            return None;
        }
    };
    let header = match read_png_header(path) {
        Ok(h) => h,
        Err(e) => {
            warnings_out.push(e.to_string());
            return None;
        }
    };
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "image.png".to_string());
    Some(MediaAsset::StaticImage {
        id: new_id("ast"),
        name,
        file_path: path.to_string_lossy().to_string(),
        width: header.width,
        height: header.height,
        bit_depth: header.bit_depth,
        color_type: header.color_type,
        has_alpha: header.has_alpha,
        total_bytes: meta.len(),
        warnings: Vec::new(),
        thumbnail_path: None,
    })
}

fn build_audio_asset(
    path: &Path,
    celari_manifest_path: Option<String>,
    warnings_out: &mut Vec<String>,
) -> Option<MediaAsset> {
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) => {
            warnings_out.push(format!("Unreadable audio {}: {}", path.display(), e));
            return None;
        }
    };
    let mut warnings = Vec::new();
    let (duration_secs, sample_rate, channels) = match probe_audio_metadata(path) {
        Ok(p) => (p.duration_secs, p.sample_rate, p.channels),
        Err(e) => {
            warnings.push(format!("Could not decode audio header: {e}"));
            warnings_out.push(format!("Audio metadata warning for {}: {}", path.display(), e));
            (0.0, 48000, 2)
        }
    };
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "audio".to_string());
    Some(MediaAsset::AudioFile {
        id: new_id("ast"),
        name,
        file_path: path.to_string_lossy().to_string(),
        duration_secs,
        sample_rate,
        channels,
        total_bytes: meta.len(),
        waveform_peaks: Vec::new(),
        celari_manifest_path,
        warnings,
    })
}

fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let lower = e.to_ascii_lowercase();
            AUDIO_EXTENSIONS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

fn is_png_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("png"))
        .unwrap_or(false)
}

#[derive(Debug, Deserialize)]
struct CelariManifest {
    format_version: Option<u32>,
    scene_name: Option<String>,
    project_title: Option<String>,
    fps: Option<CelariFps>,
    resolution: Option<CelariResolution>,
    audio: Option<CelariAudio>,
    frames: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct CelariFps {
    num: Option<f64>,
    den: Option<f64>,
    f64: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct CelariResolution {
    width: u32,
    height: u32,
}

#[derive(Debug, Deserialize)]
struct CelariAudio {
    path: String,
    sample_rate: Option<u32>,
    channels: Option<u16>,
}

/// Scans a Celari `ImageSequenceAudioBackend` export directory containing `manifest_export.json`.
pub fn scan_celari_bundle(dir: &Path, default_fps: u32) -> Result<ScanResult> {
    let manifest_path = if dir.is_file() {
        dir.to_path_buf()
    } else {
        dir.join("manifest_export.json")
    };
    let root_dir = manifest_path
        .parent()
        .ok_or_else(|| CinetyrError::NotFound("Invalid manifest path".to_string()))?;
    let content = fs::read_to_string(&manifest_path)?;
    let manifest: CelariManifest = serde_json::from_str(&content)?;
    let _ = manifest.format_version;

    let fps_val = manifest
        .fps
        .and_then(|f| {
            f.f64.or_else(|| {
                let n = f.num?;
                let d = f.den.unwrap_or(1.0);
                if d > 0.0 {
                    Some(n / d)
                } else {
                    None
                }
            })
        })
        .unwrap_or(default_fps.max(1) as f64);

    let mut result = ScanResult::default();
    let manifest_str = manifest_path.to_string_lossy().to_string();

    let mut parsed_entries = Vec::with_capacity(manifest.frames.len());
    for (fallback_idx, rel) in manifest.frames.iter().enumerate() {
        let abs = root_dir.join(rel);
        if let Some(parsed) = parse_sequence_filename(&abs) {
            parsed_entries.push((parsed.index, parsed.digits, abs));
        } else {
            parsed_entries.push(((fallback_idx + 1) as u64, format!("{:06}", fallback_idx + 1), abs));
        }
    }

    let scene_label = manifest
        .scene_name
        .or(manifest.project_title)
        .unwrap_or_else(|| "Celari Scene".to_string());
    let frames_dir = manifest
        .frames
        .first()
        .map(|f| root_dir.join(f))
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| root_dir.to_path_buf());

    if let Some(mut seq_asset) = build_sequence_asset(
        &scene_label,
        "_",
        &frames_dir,
        parsed_entries,
        default_fps,
        Some(manifest_str.clone()),
        &mut result.warnings,
    ) {
        if let MediaAsset::ImageSequence {
            ref mut interpreted_fps,
            ref mut width,
            ref mut height,
            ..
        } = seq_asset
        {
            *interpreted_fps = fps_val;
            if let Some(res) = manifest.resolution {
                if *width == 0 || *height == 0 {
                    *width = res.width;
                    *height = res.height;
                }
            }
        }
        result.assets.push(seq_asset);
    }

    if let Some(audio) = manifest.audio {
        let audio_path = root_dir.join(&audio.path);
        if audio_path.exists() {
            if let Some(mut asset) =
                build_audio_asset(&audio_path, Some(manifest_str), &mut result.warnings)
            {
                if let MediaAsset::AudioFile {
                    ref mut sample_rate,
                    ref mut channels,
                    ..
                } = asset
                {
                    if let Some(sr) = audio.sample_rate {
                        *sample_rate = sr;
                    }
                    if let Some(ch) = audio.channels {
                        *channels = ch;
                    }
                }
                result.assets.push(asset);
            }
        } else {
            result.warnings.push(format!(
                "Celari manifest referenced missing audio file: {}",
                audio_path.display()
            ));
        }
    }

    Ok(result)
}

fn collect_files(dir: &Path, recursive: bool, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if recursive {
                collect_files(&path, true, out);
            }
        } else if path.is_file() {
            out.push(path);
        }
    }
}

/// Scans files and/or folders, detecting Celari bundles, PNG sequences, static PNGs, and audio files.
pub fn scan_media_paths(
    paths: &[String],
    recursive: bool,
    default_fps: u32,
    force_single_frame: bool,
) -> Result<ScanResult> {
    let mut result = ScanResult::default();
    let mut loose_files = Vec::new();
    let mut consumed_dirs = HashSet::new();

    for raw in paths {
        let p = PathBuf::from(raw);
        if !p.exists() {
            result
                .warnings
                .push(format!("Path does not exist: {}", p.display()));
            continue;
        }
        if p.is_dir() {
            let manifest = p.join("manifest_export.json");
            if manifest.is_file() {
                if let Ok(bundle) = scan_celari_bundle(&p, default_fps) {
                    if !bundle.assets.is_empty() {
                        result.assets.extend(bundle.assets);
                        result.warnings.extend(bundle.warnings);
                        consumed_dirs.insert(p);
                        continue;
                    }
                }
            }
            let mut found = Vec::new();
            collect_files(&p, recursive, &mut found);
            // Also detect nested Celari bundles when scanning recursively.
            if recursive {
                let manifests: Vec<PathBuf> = found
                    .iter()
                    .filter(|f| {
                        f.file_name()
                            .map(|n| n == "manifest_export.json")
                            .unwrap_or(false)
                    })
                    .cloned()
                    .collect();
                for m in manifests {
                    if let Some(bundle_dir) = m.parent() {
                        if let Ok(bundle) = scan_celari_bundle(bundle_dir, default_fps) {
                            if !bundle.assets.is_empty() {
                                result.assets.extend(bundle.assets);
                                result.warnings.extend(bundle.warnings);
                                consumed_dirs.insert(bundle_dir.to_path_buf());
                            }
                        }
                    }
                }
            }
            for f in found {
                if consumed_dirs.iter().any(|cd| f.starts_with(cd)) {
                    continue;
                }
                loose_files.push(f);
            }
        } else if p.is_file() {
            if p.file_name()
                .map(|n| n == "manifest_export.json")
                .unwrap_or(false)
            {
                let bundle = scan_celari_bundle(&p, default_fps)?;
                result.assets.extend(bundle.assets);
                result.warnings.extend(bundle.warnings);
            } else {
                loose_files.push(p);
            }
        }
    }

    // If user selected exactly one PNG file and did not force single frame, probe siblings.
    let single_png_selection =
        paths.len() == 1 && loose_files.len() == 1 && is_png_file(&loose_files[0]);

    let mut png_files = Vec::new();
    let mut audio_files = Vec::new();
    for f in loose_files {
        if is_png_file(&f) {
            png_files.push(f);
        } else if is_audio_file(&f) {
            audio_files.push(f);
        }
    }

    if single_png_selection && !force_single_frame {
        let target = &png_files[0];
        if let Some(parsed) = parse_sequence_filename(target) {
            let group_target = group_key_loose(&parsed.key);
            if let Ok(rd) = fs::read_dir(&parsed.key.dir) {
                let mut siblings = Vec::new();
                for entry in rd.flatten() {
                    let sp = entry.path();
                    if let Some(cand) = parse_sequence_filename(&sp) {
                        if group_key_loose(&cand.key) == group_target {
                            siblings.push((cand.index, cand.digits, sp));
                        }
                    }
                }
                if siblings.len() > 1 {
                    siblings.sort_by_key(|(idx, _, _)| *idx);
                    let start_index = siblings.first().map(|x| x.0).unwrap_or(0);
                    let end_index = siblings.last().map(|x| x.0).unwrap_or(0);
                    result.sequence_probes.push(ProbeSequenceInfo {
                        target_file: target.to_string_lossy().to_string(),
                        pattern: format_pattern(
                            &parsed.key,
                            parsed.digits.len(),
                            parsed.key.pad_width > 0,
                        ),
                        frame_count: siblings.len(),
                        start_index,
                        end_index,
                        source_dir: parsed.key.dir.to_string_lossy().to_string(),
                    });
                }
            }
        }
    }

    if force_single_frame {
        for p in png_files {
            if let Some(a) = build_static_asset(&p, &mut result.warnings) {
                result.assets.push(a);
            }
        }
    } else {
        // Group PNGs by (dir, prefix, separator) using natural numeric sort.
        let mut groups: BTreeMap<(PathBuf, String, String), Vec<(u64, String, PathBuf)>> =
            BTreeMap::new();
        let mut singles: Vec<PathBuf> = Vec::new();

        for p in png_files {
            if let Some(parsed) = parse_sequence_filename(&p) {
                let gkey = group_key_loose(&parsed.key);
                groups
                    .entry(gkey)
                    .or_default()
                    .push((parsed.index, parsed.digits, p));
            } else {
                singles.push(p);
            }
        }

        for ((dir, prefix, separator), entries) in groups {
            if entries.len() >= 2 {
                if let Some(asset) = build_sequence_asset(
                    &prefix,
                    &separator,
                    &dir,
                    entries,
                    default_fps,
                    None,
                    &mut result.warnings,
                ) {
                    result.assets.push(asset);
                }
            } else if let Some((_, _, single_path)) = entries.into_iter().next() {
                singles.push(single_path);
            }
        }

        singles.sort();
        for s in singles {
            if let Some(asset) = build_static_asset(&s, &mut result.warnings) {
                result.assets.push(asset);
            }
        }
    }

    audio_files.sort();
    for a in audio_files {
        if let Some(asset) = build_audio_asset(&a, None, &mut result.warnings) {
            result.assets.push(asset);
        }
    }

    Ok(result)
}

/// Re-scans an existing `ImageSequence` asset on disk, preserving its ID, FPS, and policy.
pub fn refresh_sequence(existing: &MediaAsset) -> Result<MediaAsset> {
    let MediaAsset::ImageSequence {
        id,
        name,
        source_dir,
        missing_policy,
        interpreted_fps,
        celari_manifest_path,
        thumbnail_path,
        ..
    } = existing
    else {
        return Ok(existing.clone());
    };

    if let Some(ref manifest_path) = celari_manifest_path {
        let mut bundle = scan_celari_bundle(Path::new(manifest_path), interpreted_fps.max(1.0) as u32)?;
        if let Some(MediaAsset::ImageSequence {
            id: ref mut new_id_val,
            missing_policy: ref mut new_pol,
            interpreted_fps: ref mut new_fps,
            thumbnail_path: ref mut new_thumb,
            ..
        }) = bundle.assets.iter_mut().find(|a| matches!(a, MediaAsset::ImageSequence { .. }))
        {
            *new_id_val = id.clone();
            *new_pol = *missing_policy;
            *new_fps = *interpreted_fps;
            *new_thumb = thumbnail_path.clone();
            return Ok(bundle
                .assets
                .into_iter()
                .find(|a| matches!(a, MediaAsset::ImageSequence { .. }))
                .unwrap());
        }
    }

    let dir = PathBuf::from(source_dir);
    let mut entries = Vec::new();
    let mut detected_sep = String::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for e in rd.flatten() {
            let p = e.path();
            if let Some(parsed) = parse_sequence_filename(&p) {
                if parsed.key.prefix == *name {
                    detected_sep = parsed.key.separator;
                    entries.push((parsed.index, parsed.digits, p));
                }
            }
        }
    }

    let mut warnings = Vec::new();
    let mut refreshed = build_sequence_asset(
        name,
        &detected_sep,
        &dir,
        entries,
        interpreted_fps.max(1.0) as u32,
        celari_manifest_path.clone(),
        &mut warnings,
    )
    .ok_or_else(|| CinetyrError::NotFound(format!("No frames found for sequence '{name}'")))?;

    if let MediaAsset::ImageSequence {
        id: ref mut r_id,
        missing_policy: ref mut r_pol,
        interpreted_fps: ref mut r_fps,
        thumbnail_path: ref mut r_thumb,
        ..
    } = refreshed
    {
        *r_id = id.clone();
        *r_pol = *missing_policy;
        *r_fps = *interpreted_fps;
        *r_thumb = thumbnail_path.clone();
    }
    Ok(refreshed)
}
