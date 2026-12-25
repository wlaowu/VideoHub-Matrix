mod fullbleed_cover;
mod metadata;
pub(super) use fullbleed_cover::compose_cover;
mod resample;

use image::RgbImage;
use videobuddy_youtube_core::publisher::{Error, Result};
pub(super) fn decode(bytes: &[u8]) -> Result<RgbImage> {
    if bytes.starts_with(&[0xff, 0xd8]) {
        let header = turbojpeg::read_header(bytes).map_err(|_| invalid())?;
        if matches!(
            header.colorspace,
            turbojpeg::Colorspace::CMYK | turbojpeg::Colorspace::YCCK
        ) {
            let decoded = turbojpeg::decompress(bytes, turbojpeg::PixelFormat::CMYK)
                .map_err(|_| invalid())?;
            let pixels = decoded
                .pixels
                .as_chunks::<4>()
                .0
                .iter()
                .flat_map(|p| {
                    p[..3]
                        .iter()
                        .map(|c| ((u32::from(*c) * u32::from(p[3]) + 127) / 255) as u8)
                })
                .collect();
            RgbImage::from_raw(decoded.width as u32, decoded.height as u32, pixels)
                .ok_or_else(invalid)
        } else {
            let decoded =
                turbojpeg::decompress(bytes, turbojpeg::PixelFormat::RGB).map_err(|_| invalid())?;
            RgbImage::from_raw(decoded.width as u32, decoded.height as u32, decoded.pixels)
                .ok_or_else(invalid)
        }
    } else {
        let image = image::load_from_memory(bytes).map_err(|_| invalid())?;
        if let image::DynamicImage::ImageLuma16(gray) = image {
            Ok(RgbImage::from_fn(gray.width(), gray.height(), |x, y| {
                image::Rgb([gray.get_pixel(x, y)[0].min(255) as u8; 3])
            }))
        } else {
            Ok(image.to_rgb8())
        }
    }
}
fn invalid() -> Error {
    Error::business(
        "image_invalid",
        "无法读取该图片，请选择有效的 JPG、PNG 或 WebP 图片。",
    )
}
pub(super) fn jpeg(image: &RgbImage, quality: i32, optimize: bool) -> Result<Vec<u8>> {
    let encode = || -> turbojpeg::Result<Vec<u8>> {
        let mut compressor = turbojpeg::Compressor::new()?;
        compressor.set_quality(quality)?;
        compressor.set_subsamp(turbojpeg::Subsamp::Sub2x2)?;
        compressor.set_optimize(optimize)?;
        compressor.compress_to_vec(turbojpeg::Image {
            pixels: image.as_raw().as_slice(),
            width: image.width() as usize,
            pitch: image.width() as usize * 3,
            height: image.height() as usize,
            format: turbojpeg::PixelFormat::RGB,
        })
    };
    encode().map_err(|e| Error::internal("JPEG encode", e))
}
fn with_comment(mut encoded: Vec<u8>, comment: Option<Vec<u8>>) -> Result<Vec<u8>> {
    if let Some(comment) = comment.filter(|c| !c.is_empty()) {
        if comment.len() > 65533 {
            return Err(Error::business(
                "image_invalid",
                "图片附加文本过长，无法保存。",
            ));
        }
        let position = encoded
            .windows(2)
            .position(|p| p == [0xff, 0xdb])
            .ok_or_else(invalid)?;
        let mut marker = vec![0xff, 0xfe];
        marker.extend_from_slice(&((comment.len() + 2) as u16).to_be_bytes());
        marker.extend(comment);
        encoded.splice(position..position, marker);
    }
    Ok(encoded)
}
pub(super) fn thumbnail_jpeg(
    bytes: &[u8],
    bounds: (u32, u32),
    quality: i32,
    optimize: bool,
) -> Result<Vec<u8>> {
    with_comment(
        jpeg(&thumbnail(decode(bytes)?, bounds), quality, optimize)?,
        metadata::comment(bytes)?,
    )
}

/// Fast display scaling is separate from the resampling used in persisted AI inputs.
pub(super) fn preview_jpeg(bytes: &[u8]) -> Result<Vec<u8>> {
    let image = decode(bytes)?;
    let preview = if image.width() > 960 || image.height() > 540 {
        image::DynamicImage::ImageRgb8(image)
            .thumbnail(960, 540)
            .into_rgb8()
    } else {
        image
    };
    jpeg(&preview, 82, false)
}
pub(super) fn cover_jpeg(bytes: &[u8]) -> Result<Vec<u8>> {
    jpeg(&cover(decode(bytes)?), 90, true)
}
pub(super) fn branding_jpeg(
    bytes: &[u8],
    asset: videobuddy_youtube_core::publisher::BrandingImage,
) -> Result<Vec<u8>> {
    use videobuddy_youtube_core::publisher::BrandingImage;
    let size = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()?
        .into_dimensions()
        .map_err(|_| invalid())?;
    if u64::from(size.0) * u64::from(size.1) > 36_000_000 {
        return Err(Error::business("image_size", "返回图片尺寸过大。"));
    }
    let source = decode(bytes)?;
    let width = f64::from(source.width());
    let height = f64::from(source.height());
    let (output, keep_comment) = match asset {
        BrandingImage::Avatar => {
            let side = width.min(height);
            let x = (width - side) / 2.0;
            let y = (height - side) / 2.0;
            (
                resample::resize_box(
                    source,
                    (800, 800),
                    (x, y, x + side, y + side),
                    resample::Filter::Lanczos,
                ),
                true,
            )
        }
        BrandingImage::Banner => {
            let size = if width / height > 2560.0 / 1440.0 {
                (2560, (height / width * 2560.0).round_ties_even() as u32)
            } else {
                ((width / height * 1440.0).round_ties_even() as u32, 1440)
            };
            let fitted = if size.0 == 0 || size.1 == 0 {
                RgbImage::new(size.0, size.1)
            } else {
                resample::resize(source, size, (width, height), resample::Filter::Lanczos)
            };
            if size == (2560, 1440) {
                (fitted, true)
            } else {
                let mut canvas = RgbImage::from_pixel(2560, 1440, image::Rgb([17, 24, 24]));
                image::imageops::replace(
                    &mut canvas,
                    &fitted,
                    (f64::from(2560 - size.0) * 0.5).round_ties_even() as i64,
                    (f64::from(1440 - size.1) * 0.5).round_ties_even() as i64,
                );
                (canvas, false)
            }
        }
    };
    let comment = if keep_comment {
        metadata::comment(bytes)?
    } else {
        None
    };
    let mut encoded = with_comment(jpeg(&output, 92, true)?, comment.clone())?;
    if encoded.len() > 6_000_000 {
        encoded = with_comment(jpeg(&output, 80, true)?, comment)?;
    }
    if encoded.len() > 6_000_000 {
        return Err(Error::business(
            "image_size",
            "生成素材超过 6MB，请检查图片服务。",
        ));
    }
    Ok(encoded)
}
pub(super) fn thumbnail(image: RgbImage, bounds: (u32, u32)) -> RgbImage {
    if image.width() <= bounds.0 && image.height() <= bounds.1 {
        return image;
    }
    let aspect = f64::from(image.width()) / f64::from(image.height());
    let (mut x, mut y) = bounds;
    if f64::from(x) / f64::from(y) >= aspect {
        let exact = f64::from(y) * aspect;
        let floor = exact.floor();
        let ceil = exact.ceil();
        x = if (aspect - floor / f64::from(y)).abs() <= (aspect - ceil / f64::from(y)).abs() {
            floor
        } else {
            ceil
        } as u32;
        x = x.max(1);
    } else {
        let exact = f64::from(x) / aspect;
        let floor = exact.floor();
        let ceil = exact.ceil();
        let error = |n: f64| {
            if n == 0.0 {
                0.0
            } else {
                (aspect - f64::from(x) / n).abs()
            }
        };
        y = if error(floor) <= error(ceil) {
            floor
        } else {
            ceil
        } as u32;
        y = y.max(1);
    }
    let factor = (
        (image.width() / x / 2).max(1),
        (image.height() / y / 2).max(1),
    );
    let extent = (
        image.width() as f64 / f64::from(factor.0),
        image.height() as f64 / f64::from(factor.1),
    );
    let reduced = resample::reduce(image, factor);
    resample::resize(reduced, (x, y), extent, resample::Filter::Bicubic)
}
pub(super) fn cover(image: RgbImage) -> RgbImage {
    let ratio = (1920.0 / f64::from(image.width())).min(1080.0 / f64::from(image.height()));
    let size = (
        (f64::from(image.width()) * ratio)
            .round_ties_even()
            .max(1.0) as u32,
        (f64::from(image.height()) * ratio)
            .round_ties_even()
            .max(1.0) as u32,
    );
    let extent = (f64::from(image.width()), f64::from(image.height()));
    let fitted = resample::resize(image, size, extent, resample::Filter::Lanczos);
    let mut canvas = RgbImage::from_pixel(1920, 1080, image::Rgb([17, 24, 24]));
    image::imageops::replace(
        &mut canvas,
        &fitted,
        i64::from((1920 - size.0) / 2),
        i64::from((1080 - size.1) / 2),
    );
    canvas
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use sha2::{Digest, Sha256};
    use std::path::Path;
    #[test]
    fn branding_fit_pad_comments_and_jpeg_match_original() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/fixtures/branding-compatibility.json");
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        for case in fixture["images"].as_array().unwrap() {
            let input = base64::engine::general_purpose::STANDARD
                .decode(case["input_base64"].as_str().unwrap())
                .unwrap();
            for asset in [
                videobuddy_youtube_core::publisher::BrandingImage::Avatar,
                videobuddy_youtube_core::publisher::BrandingImage::Banner,
            ] {
                let bytes = branding_jpeg(&input, asset).unwrap();
                assert_eq!(
                    format!("{:x}", Sha256::digest(bytes)),
                    case[format!("{}_sha256", asset.name())],
                    "{} {}x{}",
                    asset.name(),
                    case["width"],
                    case["height"]
                );
            }
        }
    }
    #[test]
    fn source_comments_remain_part_of_reference_fingerprints_and_cover_fits() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/fixtures/image-compatibility.json");
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        for case in fixture["comments"].as_array().unwrap() {
            let input = base64::engine::general_purpose::STANDARD
                .decode(case["input_base64"].as_str().unwrap())
                .unwrap();
            let bytes = thumbnail_jpeg(&input, (1536, 1536), 88, false).unwrap();
            assert_eq!(
                format!("{:x}", Sha256::digest(bytes)),
                case["jpeg_sha256"],
                "comment {}",
                case["name"]
            );
        }
        for case in fixture["decoded"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["cover_sha256"].is_string())
        {
            let input = base64::engine::general_purpose::STANDARD
                .decode(case["input_base64"].as_str().unwrap())
                .unwrap();
            assert_eq!(
                format!("{:x}", Sha256::digest(cover_jpeg(&input).unwrap())),
                case["cover_sha256"],
                "cover {}",
                case["name"]
            );
        }
    }
    #[test]
    fn original_file_decoding_matches_pillow_rgb_conversion() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/fixtures/image-compatibility.json");
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        for case in fixture["decoded"].as_array().unwrap() {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(case["input_base64"].as_str().unwrap())
                .unwrap();
            let output = decode(&bytes).unwrap_or_else(|e| panic!("{}: {e}", case["name"]));
            assert_eq!(
                format!("{:x}", Sha256::digest(output.as_raw())),
                case["rgb_sha256"],
                "RGB {}",
                case["name"]
            );
            assert_eq!(
                format!("{:x}", Sha256::digest(jpeg(&output, 88, false).unwrap())),
                case["jpeg_sha256"],
                "JPEG {}",
                case["name"]
            );
        }
    }
    #[test]
    fn pillow_synthetic_pixels_and_jpeg_fingerprint_are_identical() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../contracts/fixtures/image-compatibility.json");
        let fixture: serde_json::Value =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            let width = case["width"].as_u64().unwrap() as u32;
            let height = case["height"].as_u64().unwrap() as u32;
            let input = RgbImage::from_fn(width, height, |x, y| {
                image::Rgb([
                    ((x * 17 + y * 3) % 256) as u8,
                    ((x * 5 + y * 19) % 256) as u8,
                    ((x * 11 + y * 7) % 256) as u8,
                ])
            });
            let output = thumbnail(
                input,
                (
                    case["bound"][0].as_u64().unwrap() as u32,
                    case["bound"][1].as_u64().unwrap() as u32,
                ),
            );
            assert_eq!(
                serde_json::json!([output.width(), output.height()]),
                case["output_size"]
            );
            assert_eq!(
                format!("{:x}", Sha256::digest(output.as_raw())),
                case["rgb_sha256"],
                "RGB {width}x{height}"
            );
            let encoded = jpeg(&output, 88, false).unwrap();
            assert_eq!(
                format!("{:x}", Sha256::digest(&encoded)),
                case["jpeg_sha256"],
                "JPEG {width}x{height}"
            );
        }
    }
}
