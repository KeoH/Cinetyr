use std::fs::File;
use std::path::Path;

use serde::{Deserialize, Serialize};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::error::{CinetyrError, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioProbe {
    pub duration_secs: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub peaks: Vec<f32>,
}

pub fn probe_audio_metadata(path: &Path) -> Result<AudioProbe> {
    let file = File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| CinetyrError::Audio(e.to_string()))?;

    let format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| CinetyrError::Audio("No default audio track found".to_string()))?;

    let params = &track.codec_params;
    let sample_rate = params.sample_rate.unwrap_or(48000);
    let channels = params
        .channels
        .map(|c| c.count() as u16)
        .unwrap_or(2);
    let duration_secs = match (params.n_frames, params.time_base) {
        (Some(n_frames), Some(tb)) => {
            let t = tb.calc_time(n_frames);
            t.seconds as f64 + t.frac
        }
        (Some(n_frames), None) => n_frames as f64 / sample_rate.max(1) as f64,
        _ => 0.0,
    };

    Ok(AudioProbe {
        duration_secs,
        sample_rate,
        channels,
        peaks: Vec::new(),
    })
}

/// Decodes an audio file with Symphonia and produces normalized mono peak buckets (`0.0..=1.0`).
pub fn extract_waveform(path: &Path, bucket_count: usize) -> Result<AudioProbe> {
    let buckets = bucket_count.clamp(16, 4096);
    let file = File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| CinetyrError::Audio(e.to_string()))?;

    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| CinetyrError::Audio("No default audio track found".to_string()))?;
    let track_id = track.id;
    let params = track.codec_params.clone();

    let mut sample_rate = params.sample_rate.unwrap_or(48000);
    let mut channels = params.channels.map(|c| c.count() as u16).unwrap_or(2);

    let mut decoder = symphonia::default::get_codecs()
        .make(&params, &DecoderOptions::default())
        .map_err(|e| CinetyrError::Audio(e.to_string()))?;

    let mut all_samples: Vec<f32> = Vec::new();
    let mut total_frames: u64 = 0;

    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref e))
                if e.kind() == std::io::ErrorKind::UnexpectedEof =>
            {
                break;
            }
            Err(SymphoniaError::ResetRequired) => break,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        };
        let spec = *decoded.spec();
        sample_rate = spec.rate;
        let ch = spec.channels.count().max(1);
        channels = ch as u16;

        let mut buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        buf.copy_interleaved_ref(decoded);
        let interleaved = buf.samples();
        let frames = interleaved.len() / ch;
        total_frames += frames as u64;

        // Downsample immediately if audio is long: store block peaks at fine granularity.
        let max_fine = 16_384;
        if all_samples.len() < max_fine * 8 {
            for f in 0..frames {
                let mut peak = 0.0f32;
                let base = f * ch;
                for c in 0..ch {
                    let v = interleaved[base + c].abs();
                    if v > peak {
                        peak = v;
                    }
                }
                all_samples.push(peak);
            }
        } else {
            // Compress by taking max per pair to bound RAM.
            let mut compressed = Vec::with_capacity(all_samples.len() / 2 + frames);
            for chunk in all_samples.chunks(2) {
                let m = chunk.iter().copied().fold(0.0f32, f32::max);
                compressed.push(m);
            }
            all_samples = compressed;
            for f in 0..frames {
                let mut peak = 0.0f32;
                let base = f * ch;
                for c in 0..ch {
                    peak = peak.max(interleaved[base + c].abs());
                }
                all_samples.push(peak);
            }
        }
    }

    let duration_secs = if sample_rate > 0 {
        total_frames as f64 / sample_rate as f64
    } else {
        0.0
    };

    let mut peaks = vec![0.0f32; buckets];
    if !all_samples.is_empty() {
        let len = all_samples.len();
        for (i, peak_slot) in peaks.iter_mut().enumerate() {
            let start = i * len / buckets;
            let end = ((i + 1) * len / buckets).max(start + 1).min(len);
            let mut m = 0.0f32;
            for &s in &all_samples[start..end] {
                if s > m {
                    m = s;
                }
            }
            *peak_slot = m.clamp(0.0, 1.0);
        }
        let global_max = peaks.iter().copied().fold(0.0f32, f32::max);
        if global_max > 0.001 && global_max < 0.99 {
            for p in &mut peaks {
                *p = (*p / global_max).clamp(0.0, 1.0);
            }
        }
    }

    Ok(AudioProbe {
        duration_secs,
        sample_rate,
        channels,
        peaks,
    })
}
