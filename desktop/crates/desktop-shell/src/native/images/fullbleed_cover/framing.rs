// Only V6 1536x1024 inputs reach this module. All distances below are source pixels.
use super::{RgbImage, blend, detailed_row, resample};
use image::imageops::{FilterType, blur, replace, resize};

const HEIGHT: u32 = 864;
const TRAVEL: u32 = 1024 - HEIGHT;
const CENTER: u32 = TRAVEL / 2;
const MARGIN: u32 = 12;

pub(super) fn render(source: RgbImage, badge: bool) -> RgbImage {
    if let Some(y) = window(&source, badge) {
        return resample::resize_box(
            source,
            (1920, 1080),
            (0., y.into(), 1536., (y + HEIGHT).into()),
            resample::Filter::Lanczos,
        );
    }
    fit(source)
}

fn window(source: &RgbImage, badge: bool) -> Option<u32> {
    // Inspect the *discarded bands*, not just the two cut lines. A blank gap
    // between two lines of type must not let the entire second line disappear.
    let detail = |y| detailed_row(source, y, 96, 1440, 6);
    let depth = |bottom: bool| {
        let row = |i| if bottom { 1023 - i } else { i };
        (0..TRAVEL + MARGIN)
            .step_by(2)
            .find(|&i| detail(row(i)) && detail(row(i + 2)))
            .unwrap_or(TRAVEL + MARGIN)
    };
    let top = depth(false);
    let bottom = depth(true);
    let min = TRAVEL.saturating_sub(bottom);
    let max = top.min(TRAVEL);
    if min > max {
        return None;
    }
    // Search the feasible interval to pixel precision. Prefer breathing room
    // on both sides, then the smallest displacement from the original crop.
    let pad = MARGIN.min((max - min) / 2);
    let y = CENTER.clamp(min + pad, max - pad);
    // A downward shift can expose detail under the badge. Conversely, an
    // upward shift can move lettering into the lower-right duration overlay.
    if badge
        && y > CENTER
        && (CENTER + 152..y + 152)
            .step_by(2)
            .any(|r| detailed_row(source, r, 0, 336, 3))
    {
        return None;
    }
    if y < CENTER
        && (y + 726..CENTER + 726)
            .step_by(2)
            .any(|r| detailed_row(source, r, 1200, 1536 - 24, 3))
    {
        return None;
    }
    Some(y)
}

fn fit(source: RgbImage) -> RgbImage {
    // Keep the full cast and typography at a uniform scale. Blend the very
    // edges into a defocused background without stretching individual sleeves.
    let fitted = resample::resize_box(
        source,
        (1620, 1080),
        (0., 0., 1536., 1024.),
        resample::Filter::Lanczos,
    );
    let small = resize(&fitted, 162, 108, FilterType::Triangle);
    let background = resize(&blur(&small, 3.6), 1920, 1080, FilterType::Triangle);
    let mut canvas = background.clone();
    replace(&mut canvas, &fitted, 150, 0);
    for i in 0..80 {
        let t = f64::from(i) / 80.;
        let opacity = (255. * (1. - t * t * (3. - 2. * t))).round() as u8;
        for x in [150 + i, 1769 - i] {
            for y in 0..1080 {
                blend(
                    canvas.get_pixel_mut(x, y),
                    background.get_pixel(x, y).0,
                    opacity,
                );
            }
        }
    }
    canvas
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;
    fn strokes(a: u32, b: u32) -> RgbImage {
        RgbImage::from_fn(1536, 1024, |x, y| {
            if x % 32 < 16
                && (512..1024).contains(&x)
                && ((a..a + 16).contains(&y) || (b - 16..b).contains(&y))
            {
                Rgb([255, 5, 5])
            } else {
                Rgb([12, 20, 23])
            }
        })
    }
    #[test]
    fn v6_preserves_both_extremes_and_separated_bottom_strokes() {
        for (a, b) in [
            (100, 860),
            (140, 930),
            (180, 840),
            (12, 820),
            (40, 860),
            (72, 884),
            (160, 961),
            (144, 992),
            (220, 1024),
            (20, 960),
            (0, 1024),
            (80, 960),
        ] {
            let source = strokes(a, b);
            let cut = window(&source, false);
            if b - a > HEIGHT {
                assert_eq!(cut, None);
            } else {
                let y = cut.unwrap();
                assert!(y <= a && y + HEIGHT >= b, "{a}..{b} -> {cut:?}");
                if a >= 92 && b <= 932 {
                    assert_eq!(y, 80);
                }
                if a < 80 {
                    assert!(y < 80);
                }
                if b > 944 {
                    assert!(y > 80);
                }
            }
        }
    }

    #[test]
    fn v6_does_not_slide_detail_under_fixed_overlays() {
        let mut source = strokes(160, 986);
        for x in 0..336 {
            for y in 240..288 {
                source.put_pixel(x, y, Rgb([if x % 24 < 12 { 255 } else { 0 }; 3]));
            }
        }
        assert!(window(&source, false).unwrap() > 80);
        assert_eq!(window(&source, true), None);
        let mut source = strokes(36, 868);
        for x in 1200..1536 {
            for y in 770..795 {
                source.put_pixel(x, y, Rgb([if x % 24 < 12 { 255 } else { 0 }; 3]));
            }
        }
        assert_eq!(window(&source, false), None);
    }

    #[test]
    fn v6_renders_a_shifted_crop_without_side_fill_and_replays_local_samples() {
        let source = strokes(160, 988);
        let top = window(&source, true).unwrap();
        assert_eq!(top, 136);
        let actual = render(source.clone(), true);
        assert_eq!(
            actual,
            resample::resize_box(
                source,
                (1920, 1080),
                (0., 136., 1536., 1000.),
                resample::Filter::Lanczos
            )
        );
        if let Some(dir) = std::env::var_os("VIDEOBUDDY_V6_SAMPLES") {
            use super::super::{CoverBadge, decode, fullbleed_cover_jpeg};
            let dir = std::path::Path::new(&dir);
            for name in ["C2", "E4"] {
                let bytes = std::fs::read(dir.join(format!("{name}.png"))).unwrap();
                let raw = decode(&bytes).unwrap();
                assert_eq!(raw.dimensions(), (1536, 1024));
                println!("{name} crop={:?}", window(&raw, true));
                let output = fullbleed_cover_jpeg(&bytes, Some(CoverBadge::Hot), 6).unwrap();
                assert_eq!(decode(&output).unwrap().dimensions(), (1920, 1080));
                assert!(output.len() <= 2 * 1024 * 1024);
                std::fs::write(dir.join(format!("{name}.jpg")), output).unwrap();
            }
        }
    }
}
