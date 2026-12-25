use super::{decode, invalid, jpeg, resample};
use image::RgbImage;
use videobuddy_youtube_core::publisher::{CoverBadge, Error, Result};

mod framing;
mod legacy;
const QUALITY: &[i32] = &[94, 88, 80, 72, 65];

mod smart;
#[cfg(test)]
fn fullbleed_cover_jpeg(raw: &[u8], badge: Option<CoverBadge>, version: u32) -> Result<Vec<u8>> {
    compose_cover(raw, badge, version, "auto")
}

pub(in crate::native) fn compose_cover(
    raw: &[u8],
    badge: Option<CoverBadge>,
    version: u32,
    layout: &str,
) -> Result<Vec<u8>> {
    let qualities: &[i32] = match version {
        0..=3 => &[90, 83, 75, 65],
        4..=8 => QUALITY,
        _ => return Err(invalid()),
    };
    let (w, h) = image::ImageReader::new(std::io::Cursor::new(raw))
        .with_guessed_format()?
        .into_dimensions()
        .map_err(|_| invalid())?;
    if u64::from(w) * u64::from(h) > 36_000_000 || w == 0 || h == 0 {
        return Err(invalid());
    }
    let image = decode(raw)?;
    let mut canvas = if matches!(version, 7 | 8) && image.dimensions() == (1536, 1024) {
        smart::render(image, badge.is_some(), layout, version)
    } else if version == 6 && image.dimensions() == (1536, 1024) {
        framing::render(image, badge.is_some())
    } else if version == 5 && image.dimensions() == (1536, 1024) && busy_bleed(&image) {
        preserve_height(image)
    } else {
        center_crop(image)
    };
    if let Some(badge) = badge {
        if version < 4 {
            legacy::composite(&mut canvas, badge)?;
        } else {
            let sprite = sprite(badge)?;
            for (x, y, pixel) in sprite.enumerate_pixels() {
                let [r, g, b, a] = pixel.0;
                if a != 0 {
                    blend(canvas.get_pixel_mut(x, y), [r, g, b], a);
                }
            }
        }
    }
    encode(&canvas, qualities)
}

fn center_crop(image: RgbImage) -> RgbImage {
    let (w, h) = image.dimensions();
    let (x, y, w, h) = if w * 9 < h * 16 {
        let crop = (w * 9 / 16).max(1);
        (0, (h - crop) / 2, w, crop)
    } else {
        let crop = (h * 16 / 9).max(1);
        ((w - crop) / 2, 0, crop, h)
    };
    resample::resize_box(
        image,
        (1920, 1080),
        (
            f64::from(x),
            f64::from(y),
            f64::from(x + w),
            f64::from(y + h),
        ),
        resample::Filter::Lanczos,
    )
}

// On 3:2 generations the model can paint lettering across the intended crop.
// Look for repeated sharp transitions on both sides of either cut. This is
// deliberately a detail detector, not an assumption about language or ink color.
fn detailed_row(image: &RgbImage, y: u32, start: u32, end: u32, required: usize) -> bool {
    let edge = |x| {
        // Include saturated lettering whose luma is close to its background.
        let a = image.get_pixel(x, y);
        let b = image.get_pixel(x + 4, y);
        (0..3).map(|c| u16::from(a[c].abs_diff(b[c]))).sum::<u16>() > 210
    };
    (start..end)
        .step_by(24)
        .filter(|&start| (start..start + 24).any(edge))
        .nth(required - 1)
        .is_some()
}

fn busy_bleed(image: &RgbImage) -> bool {
    let busy = |y| detailed_row(image, y, 96, 1440, 6);
    [80, 944]
        .into_iter()
        .any(|cut| busy(cut) && busy(cut - 8) && busy(cut + 8))
}

fn preserve_height(image: RgbImage) -> RgbImage {
    let fitted = resample::resize_box(
        image,
        (1620, 1080),
        (0., 0., 1536., 1024.),
        resample::Filter::Lanczos,
    );
    let mut canvas = RgbImage::new(1920, 1080);
    image::imageops::replace(&mut canvas, &fitted, 150, 0);
    // A quadratic meets the unwarped center at unit slope. No reflected text.
    for x in 0..300u32 {
        let pos = f64::from(x * x) / 600.;
        let i = pos.floor() as u32;
        let a = (pos.fract() * 255.).round() as u8;
        for y in 0..1080 {
            for (out, first, second) in [(x, i, i + 1), (1919 - x, 1619 - i, 1618 - i)] {
                let mut pixel = *fitted.get_pixel(first, y);
                blend(&mut pixel, fitted.get_pixel(second, y).0, a);
                canvas.put_pixel(out, y, pixel);
            }
        }
    }
    // Feather the peripheral stretch into soft focus, leaving the center sharp.
    use image::imageops::{FilterType, blur, resize};
    let small = resize(&canvas, 192, 108, FilterType::Triangle);
    let soft = resize(&blur(&small, 2.5), 1920, 1080, FilterType::Triangle);
    for x in 0..250 {
        let a = ((250 - x) * (250 - x) * 255 / 62500) as u8;
        for i in [x, 1919 - x] {
            for y in 0..1080 {
                let color = soft.get_pixel(i, y);
                blend(canvas.get_pixel_mut(i, y), color.0, a);
            }
        }
    }
    canvas
}

fn encode(canvas: &RgbImage, qualities: &[i32]) -> Result<Vec<u8>> {
    for &quality in qualities {
        let encoded = jpeg(canvas, quality, true)?;
        if encoded.len() <= 2 * 1024 * 1024 {
            return Ok(encoded);
        }
    }
    Err(Error::business(
        "image_size",
        "生成封面超过 2MB，请更换封面。",
    ))
}

fn blend(target: &mut image::Rgb<u8>, color: [u8; 3], alpha: u8) {
    let alpha = u16::from(alpha);
    for (channel, source) in target.0.iter_mut().zip(color) {
        *channel =
            ((u16::from(source) * alpha + u16::from(*channel) * (255 - alpha) + 127) / 255) as u8;
    }
}

fn sprite(badge: CoverBadge) -> Result<image::RgbaImage> {
    let bytes: &[u8] = match badge {
        CoverBadge::Hot => include_bytes!("badge-sprites/hot.png"),
        CoverBadge::ViralZh => include_bytes!("badge-sprites/viral_zh.png"),
        CoverBadge::New => include_bytes!("badge-sprites/new.png"),
        CoverBadge::NewZh => include_bytes!("badge-sprites/new_zh.png"),
        CoverBadge::Top1 => include_bytes!("badge-sprites/top_1.png"),
        CoverBadge::Full => include_bytes!("badge-sprites/full.png"),
        CoverBadge::FullEp => include_bytes!("badge-sprites/full_ep.png"),
        CoverBadge::OngoingZh => include_bytes!("badge-sprites/ongoing_zh.png"),
        CoverBadge::CompleteZh => include_bytes!("badge-sprites/complete_zh.png"),
    };
    match image::load_from_memory_with_format(bytes, image::ImageFormat::Png) {
        Ok(image::DynamicImage::ImageRgba8(sprite)) if sprite.dimensions() == (410, 190) => {
            Ok(sprite)
        }
        _ => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;
    const BADGES: [CoverBadge; 9] = [
        CoverBadge::Hot,
        CoverBadge::ViralZh,
        CoverBadge::Top1,
        CoverBadge::New,
        CoverBadge::NewZh,
        CoverBadge::Full,
        CoverBadge::FullEp,
        CoverBadge::OngoingZh,
        CoverBadge::CompleteZh,
    ];

    #[test]
    fn sprites_include_shadows_and_fit_original_canvas_safe_corner() {
        for badge in BADGES {
            let image = sprite(badge).unwrap();
            let (mut left, mut top, mut right, mut bottom) = (410, 190, 0, 0);
            let mut translucent = 0;
            for (x, y, pixel) in image.enumerate_pixels() {
                if pixel[3] == 0 {
                    continue;
                }
                if pixel[3] < 255 {
                    translucent += 1;
                }
                left = left.min(x);
                top = top.min(y);
                right = right.max(x);
                bottom = bottom.max(y);
            }
            assert!(
                left > 0 && top > 0 && right < 409 && bottom < 189,
                "clipped {badge:?}"
            );
            assert!((right + 1) * 100 <= 1920 * 23 && (bottom + 1) * 100 <= 1080 * 22);
            assert!(translucent > 1000 && right - left > 300 && bottom - top > 130);
            // Reverse the 1.25x enlargement and restore the discarded top 80px.
            assert!((right + 1) * 80 <= 1536 * 23);
            assert!((bottom + 1) * 80 + 8000 <= 1024 * 26);
        }
    }

    #[test]
    fn v4_jpeg_uses_first_fitting_quality_and_enforces_size_limit() {
        assert_eq!(QUALITY, [94, 88, 80, 72, 65]);
        let mut seed = 11u32;
        let noisy = RgbImage::from_fn(1920, 1080, |_, _| {
            Rgb(std::array::from_fn(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                // Maximize local contrast. Uniform RGB noise can fit at 94.
                if seed & 0x8000_0000 == 0 { 0 } else { 255 }
            }))
        });
        let limit = 2 * 1024 * 1024;
        let high = jpeg(&noisy, 94, true).unwrap();
        assert!(high.len() > limit);
        let best = encode(&noisy, QUALITY).unwrap();
        assert!(best.len() <= limit);
        let expected = QUALITY
            .iter()
            .map(|&q| jpeg(&noisy, q, true).unwrap())
            .find(|bytes| bytes.len() <= limit)
            .unwrap();
        assert!(best == expected);
        assert!(encode(&noisy, &[65]).unwrap().len() <= limit);
    }

    #[test]
    fn v4_centers_1536_by_864_and_renders_full_bleed() {
        let gradient = RgbImage::from_fn(1536, 1024, |_, y| Rgb([56, (y / 4) as u8, 122]));
        let mut input = std::io::Cursor::new(Vec::new());
        gradient
            .write_to(&mut input, image::ImageFormat::Png)
            .unwrap();
        let raw = input.into_inner();
        let plain = fullbleed_cover_jpeg(&raw, None, 4).unwrap();
        assert_eq!(plain, fullbleed_cover_jpeg(&raw, None, 5).unwrap());
        assert_eq!(plain, fullbleed_cover_jpeg(&raw, None, 6).unwrap());
        assert_eq!(plain, fullbleed_cover_jpeg(&raw, None, 7).unwrap());
        assert_eq!(plain, fullbleed_cover_jpeg(&raw, None, 8).unwrap());
        assert!(fullbleed_cover_jpeg(&raw, None, 9).is_err());
        let image = decode(&plain).unwrap();
        assert_eq!(image.dimensions(), (1920, 1080));
        for x in [0, 1919] {
            assert!(image.get_pixel(x, 0)[1].abs_diff(20) <= 2);
            assert!(image.get_pixel(x, 1079)[1].abs_diff(235) <= 2);
        }
        for &quality in QUALITY {
            let bytes = jpeg(&image, quality, true).unwrap();
            assert!(bytes.len() <= 2 * 1024 * 1024);
        }
        assert_eq!(
            fullbleed_cover_jpeg(&raw, Some(CoverBadge::Hot), 4).unwrap(),
            fullbleed_cover_jpeg(&raw, Some(CoverBadge::Hot), 5).unwrap()
        );
        let hot = decode(&fullbleed_cover_jpeg(&raw, Some(CoverBadge::Hot), 4).unwrap()).unwrap();
        assert_eq!(hot.get_pixel(960, 540), image.get_pixel(960, 540));
        assert_ne!(hot.get_pixel(190, 91), image.get_pixel(190, 91));
        if let Some(dir) = std::env::var_os("VIDEOBUDDY_BADGE_SAMPLES") {
            let root = std::path::Path::new(&dir);
            for group in ["bright", "dark"] {
                let raw = std::fs::read(root.join(format!("{group}.png"))).unwrap();
                let out = root.join(group);
                std::fs::create_dir_all(&out).unwrap();
                for badge in BADGES.map(Some).into_iter().chain([None]) {
                    let bytes = fullbleed_cover_jpeg(&raw, badge, 4).unwrap();
                    assert_eq!(decode(&bytes).unwrap().dimensions(), (1920, 1080));
                    assert!(bytes.len() <= 2 * 1024 * 1024);
                    let name = badge.map_or_else(|| "None".to_owned(), |b| format!("{b:?}"));
                    std::fs::write(out.join(format!("{name}.jpg")), bytes).unwrap();
                }
            }
        }
    }

    #[test]
    fn v5_keeps_strokes_across_either_cut_and_leaves_quiet_bleed_alone() {
        for (cut, sample_y) in [(80, 32), (944, 992)] {
            let source = RgbImage::from_fn(1536, 1024, |x, y| {
                let stroke = (512..1024).contains(&x) && x % 32 < 16 && y.abs_diff(cut) <= 50;
                Rgb([if stroke { 255 } else { 10 }, 10, 10])
            });
            assert!(busy_bleed(&source));
            let mut input = std::io::Cursor::new(Vec::new());
            source
                .write_to(&mut input, image::ImageFormat::Png)
                .unwrap();
            let bytes = fullbleed_cover_jpeg(input.get_ref(), None, 5).unwrap();
            let result = decode(&bytes).unwrap();
            assert_eq!(result.dimensions(), (1920, 1080));
            assert!(result.get_pixel(968, sample_y * 1080 / 1024)[0] > 200);
            assert_ne!(
                bytes,
                fullbleed_cover_jpeg(input.get_ref(), None, 4).unwrap()
            );
        }
        let seam = RgbImage::from_fn(1536, 1024, |x, _| Rgb([if x < 768 { 255 } else { 0 }; 3]));
        assert!(!busy_bleed(&seam));
    }

    #[test]
    fn v5_wide_canvas_preserves_edges_and_all_badges_fit_the_final_frame() {
        let wide = RgbImage::from_fn(1024, 576, |x, _| Rgb([(x / 4) as u8, 90, 130]));
        let mut buffer = std::io::Cursor::new(Vec::new());
        wide.write_to(&mut buffer, image::ImageFormat::Png).unwrap();
        let raw = buffer.into_inner();
        let dir = std::env::var_os("VIDEOBUDDY_V5_SAMPLES").map(std::path::PathBuf::from);
        for (index, badge) in BADGES.map(Some).into_iter().chain([None]).enumerate() {
            let sample = dir
                .as_ref()
                .map(|root| std::fs::read(root.join(format!("{index}.png"))).unwrap());
            let bytes = fullbleed_cover_jpeg(sample.as_deref().unwrap_or(&raw), badge, 5).unwrap();
            assert!(bytes.len() <= 2 * 1024 * 1024);
            let image = decode(&bytes).unwrap();
            assert_eq!(image.dimensions(), (1920, 1080));
            if let Some(root) = &dir {
                std::fs::write(root.join(format!("{index}.jpg")), bytes).unwrap();
            } else {
                assert!(image.get_pixel(0, 1079)[0] < 5 && image.get_pixel(1919, 1079)[0] > 250);
                let differs = (0..190).step_by(6).any(|y| {
                    (0..410)
                        .step_by(6)
                        .any(|x| image.get_pixel(x, y)[1].abs_diff(90) > 18)
                });
                assert_eq!(differs, badge.is_some());
            }
        }
    }
}
