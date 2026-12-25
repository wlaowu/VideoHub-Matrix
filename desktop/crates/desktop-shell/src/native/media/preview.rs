use super::images;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    sync::Mutex,
};
use videobuddy_youtube_core::publisher::{Error, OriginalPreview, Result};

const MAX_ENTRIES: usize = 64;
const MAX_BYTES: usize = 16 * 1024 * 1024;

pub(super) fn original(path: &Path) -> Result<OriginalPreview> {
    let invalid = || Error::business("image_preview_invalid", "原图不可读取或超过预览大小限制。");
    let file = fs::File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() || !(1..=MAX_BYTES as u64).contains(&metadata.len()) {
        return Err(invalid());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != metadata.len() {
        return Err(invalid());
    }
    let reader = image::ImageReader::new(Cursor::new(&bytes)).with_guessed_format()?;
    let mime = match reader.format() {
        Some(image::ImageFormat::Jpeg) => "jpeg",
        Some(image::ImageFormat::Png) => "png",
        Some(image::ImageFormat::WebP) => "webp",
        _ => return Err(invalid()),
    };
    let (width, height) = reader.into_dimensions().map_err(|_| invalid())?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > 36_000_000 {
        return Err(invalid());
    }
    let data = format!(
        "data:image/{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    );
    Ok(OriginalPreview {
        data,
        width,
        height,
    })
}

struct Entry {
    path: PathBuf,
    digest: [u8; 32],
    data: String,
}

#[derive(Default)]
struct State {
    entries: VecDeque<Entry>,
    bytes: usize,
}

/// Display-only results live within this NativeMedia instance and never change source images.
#[derive(Default)]
pub(super) struct PreviewCache {
    state: Mutex<State>,
}

impl PreviewCache {
    pub(super) fn read(&self, path: &Path) -> Result<String> {
        // Hash the current bytes so equal-size replacements and preserved timestamps stay fresh.
        // Reading first also keeps missing/unreadable files from returning an old cached image.
        let source = fs::read(path)?;
        let digest: [u8; 32] = Sha256::digest(&source).into();
        let mut state = self
            .state
            .lock()
            .map_err(|error| Error::internal("image preview cache", error))?;
        if let Some(index) = state
            .entries
            .iter()
            .position(|entry| entry.path == path && entry.digest == digest)
            && let Some(entry) = state.entries.remove(index)
        {
            let data = entry.data.clone();
            state.entries.push_back(entry);
            return Ok(data);
        }

        // Keep one encode in flight. Only image preview requests share this cache lock.
        let bytes = images::preview_jpeg(&source)?;
        let data = format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        );
        if let Some(index) = state.entries.iter().position(|entry| entry.path == path)
            && let Some(previous) = state.entries.remove(index)
        {
            state.bytes -= previous.data.len();
        }
        if data.len() <= MAX_BYTES {
            while state.entries.len() >= MAX_ENTRIES || state.bytes + data.len() > MAX_BYTES {
                let Some(oldest) = state.entries.pop_front() else {
                    break;
                };
                state.bytes -= oldest.data.len();
            }
            state.bytes += data.len();
            state.entries.push_back(Entry {
                path: path.to_path_buf(),
                digest,
                data: data.clone(),
            });
        }
        Ok(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image_bytes(color: [u8; 3]) -> Vec<u8> {
        let image = image::RgbImage::from_pixel(32, 18, image::Rgb(color));
        let mut bytes = images::jpeg(&image, 90, false).unwrap();
        bytes.resize(4096, 0);
        bytes
    }

    #[test]
    fn display_preview_fits_landscape_portrait_and_small_images() {
        for (width, height, expected) in [
            (1920, 1080, (960, 540)),
            (1080, 1920, (304, 540)),
            (32, 18, (32, 18)),
        ] {
            let image = image::RgbImage::from_pixel(width, height, image::Rgb([30, 80, 140]));
            let encoded = images::preview_jpeg(&images::jpeg(&image, 90, false).unwrap()).unwrap();
            let actual = image::load_from_memory(&encoded).unwrap();
            assert_eq!((actual.width(), actual.height()), expected);
        }
    }

    #[test]
    fn original_preview_returns_unmodified_pixels_and_leaves_thumbnail_bounds_intact() {
        let directory = tempfile::tempdir().unwrap();
        for (width, height) in [(1920, 1080), (1080, 1440)] {
            let path = directory.path().join("actual.png");
            image::RgbImage::from_pixel(width, height, image::Rgb([30, 80, 140]))
                .save(&path)
                .unwrap();
            let image = original(&path).unwrap();
            assert_eq!((image.width, image.height), (width, height));
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(image.data.strip_prefix("data:image/png;base64,").unwrap())
                .unwrap();
            assert_eq!(bytes, fs::read(&path).unwrap());
            let thumbnail = PreviewCache::default().read(&path).unwrap();
            assert!(thumbnail.starts_with("data:image/jpeg;base64,"));
        }
    }

    #[test]
    fn changed_bytes_with_same_length_and_timestamp_refresh_and_errors_can_retry() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("cover.jpg");
        fs::write(&path, image_bytes([30, 80, 140])).unwrap();
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        let cache = PreviewCache::default();
        let original = cache.read(&path).unwrap();
        fs::write(&path, image_bytes([140, 50, 20])).unwrap();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(modified))
            .unwrap();
        assert_eq!(fs::metadata(&path).unwrap().len(), 4096);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), modified);
        let updated = cache.read(&path).unwrap();
        assert_ne!(updated, original);
        fs::write(&path, b"invalid image").unwrap();
        assert!(cache.read(&path).is_err());
        fs::remove_file(&path).unwrap();
        assert!(cache.read(&path).is_err());
        fs::write(&path, image_bytes([140, 50, 20])).unwrap();
        assert_eq!(cache.read(&path).unwrap(), updated);
    }

    #[test]
    fn entries_are_bounded_and_a_recent_read_survives_eviction() {
        let directory = tempfile::tempdir().unwrap();
        let cache = PreviewCache::default();
        for index in 0..MAX_ENTRIES {
            let path = directory.path().join(format!("{index}.jpg"));
            fs::write(&path, image_bytes([index as u8, 80, 140])).unwrap();
            cache.read(&path).unwrap();
        }
        let first = directory.path().join("0.jpg");
        cache.read(&first).unwrap();
        let extra = directory.path().join("extra.jpg");
        fs::write(&extra, image_bytes([200, 80, 140])).unwrap();
        cache.read(&extra).unwrap();
        let state = cache.state.lock().unwrap();
        assert_eq!(state.entries.len(), MAX_ENTRIES);
        assert!(state.bytes <= MAX_BYTES);
        assert!(state.entries.iter().any(|entry| entry.path == first));
        assert!(
            !state
                .entries
                .iter()
                .any(|entry| entry.path == directory.path().join("1.jpg"))
        );
    }
}
