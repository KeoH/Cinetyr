use crate::project::{new_id, SubtitleCue};

fn parse_timestamp_ms(ts: &str) -> Option<u64> {
    let ts = ts.trim().replace('.', ",");
    let (hms, ms_str) = ts.split_once(',')?;
    let mut parts = hms.split(':');
    let h: u64 = parts.next()?.trim().parse().ok()?;
    let m: u64 = parts.next()?.trim().parse().ok()?;
    let s: u64 = parts.next()?.trim().parse().ok()?;
    let ms_norm = format!("{ms_str:0<3}");
    let ms: u64 = ms_norm[..3].parse().ok()?;
    Some(((h * 3600) + (m * 60) + s) * 1000 + ms)
}

fn format_timestamp_ms(ms_total: u64) -> String {
    let h = ms_total / 3_600_000;
    let rem = ms_total % 3_600_000;
    let m = rem / 60_000;
    let rem = rem % 60_000;
    let s = rem / 1000;
    let ms = rem % 1000;
    format!("{h:02}:{m:02}:{s:02},{ms:03}")
}

pub fn parse_srt(content: &str, track_id: &str, fps: u32) -> Vec<SubtitleCue> {
    let fps_f = fps.max(1) as f64;
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n");
    let mut cues = Vec::new();

    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block.lines().map(str::trim_end).collect();
        if lines.is_empty() {
            continue;
        }
        let time_line_idx = lines
            .iter()
            .position(|l| l.contains("-->"));
        let Some(idx) = time_line_idx else {
            continue;
        };
        let Some((start_s, end_s)) = lines[idx].split_once("-->") else {
            continue;
        };
        let (Some(start_ms), Some(end_ms)) =
            (parse_timestamp_ms(start_s), parse_timestamp_ms(end_s))
        else {
            continue;
        };
        let text = lines[idx + 1..].join("\n").trim().to_string();
        if text.is_empty() {
            continue;
        }
        let start_frame = ((start_ms as f64 / 1000.0) * fps_f).round() as u64;
        let end_frame = ((end_ms as f64 / 1000.0) * fps_f)
            .round()
            .max((start_frame + 1) as f64) as u64;
        cues.push(SubtitleCue {
            id: new_id("sub"),
            track_id: track_id.to_string(),
            start_frame,
            end_frame,
            text,
        });
    }

    cues.sort_by_key(|c| c.start_frame);
    cues
}

pub fn serialize_srt(cues: &[SubtitleCue], fps: u32) -> String {
    let fps_f = fps.max(1) as f64;
    let mut sorted: Vec<&SubtitleCue> = cues.iter().collect();
    sorted.sort_by_key(|c| (c.start_frame, c.end_frame));

    let mut out = String::new();
    for (i, cue) in sorted.iter().enumerate() {
        let start_ms = ((cue.start_frame as f64 / fps_f) * 1000.0).round() as u64;
        let end_ms = ((cue.end_frame.max(cue.start_frame + 1) as f64 / fps_f) * 1000.0).round() as u64;
        if i > 0 {
            out.push('\n');
        }
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n",
            i + 1,
            format_timestamp_ms(start_ms),
            format_timestamp_ms(end_ms),
            cue.text.trim()
        ));
    }
    out
}
