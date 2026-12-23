use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use image::imageops::FilterType;
use rayon::prelude::*;

use crate::error::Result;

fn cache_filename(source: &Path, max_width: u32) -> String {
    let mut hasher = DefaultHasher::new();
    source.to_string_lossy().hash(&mut hasher);
    if let Ok(meta) = fs::metadata(source) {
        meta.len().hash(&mut hasher);
        if let Ok(mtime) = meta.modified() {
            mtime.hash(&mut hasher);
        }
    }
    max_width.hash(&mut hasher);
    format!("thumb_{:016x}.png", hasher.finish())
}

/// Generates a downscaled PNG thumbnail in `cache_dir`, returning its absolute path.
pub fn generate_thumbnail(source: &Path, cache_dir: &Path, max_width: u32) -> Result<PathBuf> {
    fs::create_dir_all(cache_dir)?;
    let out_path = cache_dir.join(cache_filename(source, max_width));
    if out_path.exists() {
        return Ok(out_path);
    }

    let img = image::open(source)?;
    let target_w = max_width.max(32).min(img.width().max(1));
    let thumb = if img.width() > target_w {
        let target_h = ((img.height() as f64 * target_w as f64) / img.width() as f64)
            .round()
            .max(1.0) as u32;
        img.resize_exact(target_w, target_h, FilterType::Triangle)
    } else {
        img
    };
    thumb.save(&out_path)?;
    Ok(out_path)
}

/// Generates thumbnails in parallel using Rayon.
pub fn generate_thumbnails_batch(
    sources: &[PathBuf],
    cache_dir: &Path,
    max_width: u32,
) -> Vec<(String, Result<PathBuf>)> {
    let _ = fs::create_dir_all(cache_dir);
    sources
        .par_iter()
        .map(|src| {
            let key = src.to_string_lossy().to_string();
            (key, generate_thumbnail(src, cache_dir, max_width))
        })
        .collect()
}
