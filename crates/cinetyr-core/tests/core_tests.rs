use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::process::Command;

use cinetyr_core::{
    build_ffmpeg_job, extract_waveform, parse_progress_block, parse_srt, scan_celari_bundle,
    scan_media_paths, serialize_srt, BlendMode, CinetyrProject, Clip, ExportOptions, ExportPreset,
    MediaAsset, MissingFramePolicy, RateControl, SpeedPreset, SubtitleCue, SubtitleMode,
    TrackKind,
};
use image::{ImageBuffer, Rgba};
use tempfile::tempdir;

fn write_png(path: &Path, w: u32, h: u32, rgba: [u8; 4]) {
    let img = ImageBuffer::from_pixel(w, h, Rgba(rgba));
    img.save(path).expect("write png");
}

fn write_sine_wav(path: &Path, sample_rate: u32, duration_secs: f32) {
    let total_samples = (sample_rate as f32 * duration_secs) as u32;
    let num_channels = 2u16;
    let bits_per_sample = 16u16;
    let byte_rate = sample_rate * num_channels as u32 * bits_per_sample as u32 / 8;
    let block_align = num_channels * bits_per_sample / 8;
    let data_size = total_samples * block_align as u32;

    let mut f = File::create(path).expect("create wav");
    f.write_all(b"RIFF").unwrap();
    f.write_all(&(36 + data_size).to_le_bytes()).unwrap();
    f.write_all(b"WAVE").unwrap();
    f.write_all(b"fmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
    f.write_all(&num_channels.to_le_bytes()).unwrap();
    f.write_all(&sample_rate.to_le_bytes()).unwrap();
    f.write_all(&byte_rate.to_le_bytes()).unwrap();
    f.write_all(&block_align.to_le_bytes()).unwrap();
    f.write_all(&bits_per_sample.to_le_bytes()).unwrap();
    f.write_all(b"data").unwrap();
    f.write_all(&data_size.to_le_bytes()).unwrap();

    for i in 0..total_samples {
        let t = i as f32 / sample_rate as f32;
        let v = ((t * 440.0 * std::f32::consts::TAU).sin() * 12000.0) as i16;
        f.write_all(&v.to_le_bytes()).unwrap();
        f.write_all(&v.to_le_bytes()).unwrap();
    }
}

#[test]
fn scans_600_frame_sequence_and_static_png_fast() {
    let dir = tempdir().unwrap();
    let src_png = dir.path().join("template.png");
    write_png(&src_png, 32, 32, [40, 180, 140, 255]);
    let raw = fs::read(&src_png).unwrap();
    fs::remove_file(&src_png).unwrap();

    for i in 1..=600 {
        fs::write(dir.path().join(format!("render_{i:04}.png")), &raw).unwrap();
    }
    fs::write(dir.path().join("logo.png"), &raw).unwrap();

    let start = std::time::Instant::now();
    let res = scan_media_paths(&[dir.path().to_string_lossy().to_string()], false, 24, false)
        .expect("scan");
    let elapsed = start.elapsed();

    assert!(elapsed.as_secs_f64() < 2.0, "scan took {elapsed:?}");
    let seqs: Vec<_> = res
        .assets
        .iter()
        .filter(|a| matches!(a, MediaAsset::ImageSequence { .. }))
        .collect();
    let statics: Vec<_> = res
        .assets
        .iter()
        .filter(|a| matches!(a, MediaAsset::StaticImage { .. }))
        .collect();
    assert_eq!(seqs.len(), 1);
    assert_eq!(statics.len(), 1);
    if let MediaAsset::ImageSequence {
        frame_files,
        missing_frames,
        has_alpha,
        ..
    } = seqs[0]
    {
        assert_eq!(frame_files.len(), 600);
        assert!(missing_frames.is_empty());
        assert!(*has_alpha);
        assert_eq!(frame_files[0].index, 1);
        assert_eq!(frame_files[599].index, 600);
    }
}

#[test]
fn detects_natural_order_missing_frames_and_corrupt_png() {
    let dir = tempdir().unwrap();
    for idx in [1, 2, 10, 12] {
        write_png(&dir.path().join(format!("shot_{idx}.png")), 16, 16, [255, 0, 0, 255]);
    }
    fs::write(dir.path().join("shot_13.png"), b"NOT_A_PNG").unwrap();

    let res = scan_media_paths(&[dir.path().to_string_lossy().to_string()], false, 24, false)
        .unwrap();
    assert!(!res.warnings.is_empty(), "corrupt png should produce warning");
    let seq = res
        .assets
        .iter()
        .find_map(|a| match a {
            MediaAsset::ImageSequence {
                frame_files,
                missing_frames,
                ..
            } => Some((frame_files, missing_frames)),
            _ => None,
        })
        .expect("sequence found");

    let indices: Vec<u64> = seq.0.iter().map(|f| f.index).collect();
    assert_eq!(indices, vec![1, 2, 10, 12]);
    assert_eq!(seq.1, &vec![3, 4, 5, 6, 7, 8, 9, 11]);
}

#[test]
fn imports_celari_manifest_bundle() {
    let dir = tempdir().unwrap();
    let frames_dir = dir.path().join("frames");
    let audio_dir = dir.path().join("audio");
    fs::create_dir_all(&frames_dir).unwrap();
    fs::create_dir_all(&audio_dir).unwrap();

    let mut frame_rels = Vec::new();
    for i in 1..=6 {
        let name = format!("intro_{i:06}.png");
        write_png(&frames_dir.join(&name), 64, 64, [20, 180, 150, 200]);
        frame_rels.push(format!("frames/{name}"));
    }
    write_sine_wav(&audio_dir.join("intro_master_48k_i16.wav"), 48000, 0.25);

    let manifest = serde_json::json!({
        "format_version": 1,
        "project_title": "Hero Cutscene",
        "scene_id": "scn_1",
        "scene_name": "Opening",
        "scene_index": 0,
        "fps": { "num": 12, "den": 1, "f64": 12.0 },
        "resolution": { "width": 64, "height": 64 },
        "frame_range": { "start": 0, "end": 6, "count": 6 },
        "transparent_background": true,
        "audio": {
            "path": "audio/intro_master_48k_i16.wav",
            "sample_rate": 48000,
            "channels": 2,
            "bit_depth": "i16",
            "total_samples": 12000
        },
        "frames": frame_rels
    });
    fs::write(
        dir.path().join("manifest_export.json"),
        serde_json::to_string_pretty(&manifest).unwrap(),
    )
    .unwrap();

    let res = scan_celari_bundle(dir.path(), 24).expect("celari bundle scan");
    assert_eq!(res.assets.len(), 2);
    match &res.assets[0] {
        MediaAsset::ImageSequence {
            interpreted_fps,
            frame_files,
            celari_manifest_path,
            ..
        } => {
            assert!((*interpreted_fps - 12.0).abs() < 0.01);
            assert_eq!(frame_files.len(), 6);
            assert!(celari_manifest_path.is_some());
        }
        _ => panic!("expected ImageSequence first"),
    }
    assert!(matches!(res.assets[1], MediaAsset::AudioFile { .. }));
}

#[test]
fn extracts_waveform_and_srt_roundtrip() {
    let dir = tempdir().unwrap();
    let wav = dir.path().join("tone.wav");
    write_sine_wav(&wav, 44100, 0.5);
    let probe = extract_waveform(&wav, 64).expect("waveform");
    assert_eq!(probe.sample_rate, 44100);
    assert_eq!(probe.channels, 2);
    assert_eq!(probe.peaks.len(), 64);
    assert!(probe.peaks.iter().any(|&p| p > 0.2));

    let cues = vec![
        SubtitleCue {
            id: "s1".into(),
            track_id: "t1".into(),
            start_frame: 0,
            end_frame: 48,
            text: "The kingdom awakens.".into(),
        },
        SubtitleCue {
            id: "s2".into(),
            track_id: "t1".into(),
            start_frame: 60,
            end_frame: 120,
            text: "Line one\nLine two".into(),
        },
    ];
    let srt = serialize_srt(&cues, 24);
    let parsed = parse_srt(&srt, "t1", 24);
    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0].start_frame, 0);
    assert_eq!(parsed[0].end_frame, 48);
    assert_eq!(parsed[1].text, "Line one\nLine two");
}

#[test]
fn parses_ffmpeg_progress_block() {
    let mut kv = HashMap::new();
    kv.insert("frame".into(), "60".into());
    kv.insert("fps".into(), "30.0".into());
    kv.insert("speed".into(), "1.25x".into());
    kv.insert("progress".into(), "continue".into());
    let ev = parse_progress_block(&kv, 120, 2.0).unwrap();
    assert_eq!(ev.current_frame, 60);
    assert!((ev.percent - 50.0).abs() < 0.01);
    assert_eq!(ev.speed, "1.25x");
    assert!((ev.eta_secs - 2.0).abs() < 0.01);
}

#[test]
fn end_to_end_ffmpeg_mp4_and_alpha_webm_render() {
    let dir = tempdir().unwrap();
    let seq_dir = dir.path().join("seq");
    fs::create_dir_all(&seq_dir).unwrap();
    let bg_path = dir.path().join("bg.png");
    let wav_path = dir.path().join("music.wav");

    write_png(&bg_path, 160, 90, [20, 30, 60, 255]);
    // Leave a gap at frame 3 to exercise HoldPrevious missing-frame policy.
    for idx in [1, 2, 4, 5, 6] {
        write_png(&seq_dir.join(format!("fg_{idx:04}.png")), 160, 90, [56, 217, 169, 180]);
    }
    write_sine_wav(&wav_path, 48000, 0.5);

    let scan = scan_media_paths(
        &[
            bg_path.to_string_lossy().to_string(),
            seq_dir.to_string_lossy().to_string(),
            wav_path.to_string_lossy().to_string(),
        ],
        false,
        24,
        false,
    )
    .unwrap();

    let mut project = CinetyrProject::new("Test Render", 160, 90, 24);
    project.assets = scan.assets;
    for asset in &mut project.assets {
        if let MediaAsset::ImageSequence {
            ref mut missing_policy,
            ..
        } = asset
        {
            *missing_policy = MissingFramePolicy::HoldPrevious;
        }
    }

    let v1 = project
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Video && t.z_index == 0)
        .unwrap()
        .id
        .clone();
    let v2 = project
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Video && t.z_index == 1)
        .unwrap()
        .id
        .clone();
    let a1 = project
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Audio)
        .unwrap()
        .id
        .clone();
    let s1 = project
        .tracks
        .iter()
        .find(|t| t.kind == TrackKind::Subtitle)
        .unwrap()
        .id
        .clone();

    let bg_id = project
        .assets
        .iter()
        .find(|a| matches!(a, MediaAsset::StaticImage { .. }))
        .unwrap()
        .id()
        .to_string();
    let fg_id = project
        .assets
        .iter()
        .find(|a| matches!(a, MediaAsset::ImageSequence { .. }))
        .unwrap()
        .id()
        .to_string();
    let aud_id = project
        .assets
        .iter()
        .find(|a| matches!(a, MediaAsset::AudioFile { .. }))
        .unwrap()
        .id()
        .to_string();

    let mut bg_clip = Clip::new(bg_id, v1, "BG", 0, 12);
    bg_clip.color_grade.contrast = 1.1;
    let mut fg_clip = Clip::new(fg_id.clone(), v2.clone(), "FG", 0, 12);
    fg_clip.fade_in_frames = 3;
    fg_clip.blend_mode = BlendMode::Normal;
    let aud_clip = Clip::new(aud_id, a1, "Music", 0, 12);
    project.clips = vec![bg_clip, fg_clip, aud_clip];
    project.subtitles.push(SubtitleCue {
        id: "sub_1".into(),
        track_id: s1,
        start_frame: 0,
        end_frame: 10,
        text: "Hello Cinetyr".into(),
    });

    // 1. MP4 H.264 render with audio & subtitle burn-in
    let mp4_out = dir.path().join("out.mp4");
    let job = build_ffmpeg_job(
        &project,
        &ExportOptions {
            output_path: mp4_out.to_string_lossy().to_string(),
            preset: ExportPreset::WebH264Mp4,
            width: 160,
            height: 90,
            fps: 24,
            use_in_out_range: false,
            background_color: "#000000".into(),
            rate_control: RateControl::Crf(23),
            speed_preset: SpeedPreset::Fast,
            omit_audio: false,
            loudnorm_lufs: None,
            subtitle_mode: SubtitleMode::BurnIn,
        },
    )
    .expect("build mp4 job");

    let output = Command::new("ffmpeg")
        .args(&job.args)
        .output()
        .expect("spawn ffmpeg");
    assert!(
        output.status.success(),
        "ffmpeg mp4 failed:\nargs: {:?}\nstderr: {}",
        job.args,
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(mp4_out.exists() && fs::metadata(&mp4_out).unwrap().len() > 500);
    let _ = fs::remove_dir_all(&job.temp_dir);

    // 2. WebM VP9 alpha render without background
    let mut alpha_proj = CinetyrProject::new("Alpha Test", 160, 90, 24);
    alpha_proj.assets = vec![project
        .assets
        .iter()
        .find(|a| a.id() == fg_id)
        .unwrap()
        .clone()];
    alpha_proj.clips = vec![Clip::new(fg_id, v2, "FG Alpha", 0, 6)];
    alpha_proj.tracks[1].id = alpha_proj.clips[0].track_id.clone();

    let webm_out = dir.path().join("out_alpha.webm");
    let webm_job = build_ffmpeg_job(
        &alpha_proj,
        &ExportOptions {
            output_path: webm_out.to_string_lossy().to_string(),
            preset: ExportPreset::WebAlphaVp9Webm,
            width: 160,
            height: 90,
            fps: 24,
            use_in_out_range: false,
            background_color: "#000000".into(),
            rate_control: RateControl::Crf(30),
            speed_preset: SpeedPreset::Fast,
            omit_audio: true,
            loudnorm_lufs: None,
            subtitle_mode: SubtitleMode::None,
        },
    )
    .expect("build webm job");

    let webm_res = Command::new("ffmpeg")
        .args(&webm_job.args)
        .output()
        .expect("spawn ffmpeg webm");
    assert!(
        webm_res.status.success(),
        "ffmpeg webm failed:\nargs: {:?}\nstderr: {}",
        webm_job.args,
        String::from_utf8_lossy(&webm_res.stderr)
    );
    assert!(webm_out.exists() && fs::metadata(&webm_out).unwrap().len() > 200);
    let _ = fs::remove_dir_all(&webm_job.temp_dir);
}
