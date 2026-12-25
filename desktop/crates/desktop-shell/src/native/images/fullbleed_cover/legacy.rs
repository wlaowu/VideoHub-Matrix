// Old receipts reserve only a 16% corner. Preserve the original capsule for those compositions.
use super::{CoverBadge, Result, RgbImage, blend, invalid};
use image::{Rgba, RgbaImage, imageops};
const HEIGHT: u32 = 68;
const RADIUS: f32 = 15.0;
const ORIGIN: (u32, u32) = (36, 32);
const SCALE: u32 = 4;

type Point = (f32, f32);

const FIRE: &[Point] = &[
    (22., 51.),
    (16., 43.),
    (17., 34.),
    (23., 25.),
    (23., 35.),
    (29., 30.),
    (35., 20.),
    (37., 14.),
    (47., 25.),
    (50., 36.),
    (54., 30.),
    (56., 41.),
    (51., 51.),
    (44., 55.),
    (33., 56.),
];
const CROWN: &[Point] = &[
    (16., 25.),
    (26., 34.),
    (36., 18.),
    (47., 34.),
    (57., 25.),
    (51., 52.),
    (22., 52.),
];
const CLAPPER: &[Point] = &[(17., 30.), (53., 30.), (53., 53.), (17., 53.)];
const CLAPPER_TOP: &[Point] = &[(15., 27.), (50., 16.), (53., 24.), (18., 35.)];
const STAR: &[Point] = &[
    (36., 15.),
    (42., 30.),
    (57., 36.),
    (42., 42.),
    (36., 57.),
    (30., 42.),
    (15., 36.),
    (30., 30.),
];

struct BadgeStyle {
    width: u32,
    mask: &'static [u8],
    icon: &'static [Point],
    start: [u8; 3],
    end: [u8; 3],
    border: [u8; 3],
}

impl From<CoverBadge> for BadgeStyle {
    fn from(badge: CoverBadge) -> Self {
        let blue = ([30, 70, 235], [16, 37, 158], [219, 234, 255]);
        let green = ([14, 159, 110], [6, 95, 70], [222, 255, 244]);
        let (width, mask, icon, colors): (u32, &[u8], &[Point], _) = match badge {
            CoverBadge::Hot => (
                236,
                include_bytes!("../badge-masks/hot.png"),
                FIRE,
                ([255, 38, 38], [196, 9, 27], [255, 239, 190]),
            ),
            CoverBadge::ViralZh => (
                236,
                include_bytes!("../badge-masks/viral_zh.png"),
                FIRE,
                ([255, 38, 38], [184, 7, 24], [255, 226, 138]),
            ),
            CoverBadge::OngoingZh => (
                308,
                include_bytes!("../badge-masks/ongoing_zh.png"),
                CLAPPER,
                blue,
            ),
            CoverBadge::CompleteZh => (
                308,
                include_bytes!("../badge-masks/complete_zh.png"),
                CLAPPER,
                ([5, 150, 105], [6, 95, 70], [244, 255, 250]),
            ),
            CoverBadge::Full => (
                244,
                include_bytes!("../badge-masks/full.png"),
                CLAPPER,
                blue,
            ),
            CoverBadge::FullEp => (
                296,
                include_bytes!("../badge-masks/full_ep.png"),
                CLAPPER,
                blue,
            ),
            CoverBadge::Top1 => (
                248,
                include_bytes!("../badge-masks/top_1.png"),
                CROWN,
                ([245, 158, 11], [180, 83, 9], [255, 243, 176]),
            ),
            CoverBadge::New => (244, include_bytes!("../badge-masks/new.png"), STAR, green),
            CoverBadge::NewZh => (
                308,
                include_bytes!("../badge-masks/new_zh.png"),
                STAR,
                green,
            ),
        };
        let (start, end, border) = colors;
        Self {
            width,
            mask,
            icon,
            start,
            end,
            border,
        }
    }
}

fn contains(point: Point, polygon: &[Point]) -> bool {
    let (x, y) = point;
    polygon
        .iter()
        .copied()
        .zip(polygon.iter().copied().cycle().skip(1))
        .fold(false, |inside, ((a, b), (c, d))| {
            inside ^ ((b > y) != (d > y) && x < (c - a) * (y - b) / (d - b) + a)
        })
}

fn capsule(x: f32, y: f32, width: f32) -> f32 {
    let dx = (x - width / 2.).abs() - (width / 2. - RADIUS);
    let dy = (y - HEIGHT as f32 / 2.).abs() - (HEIGHT as f32 / 2. - RADIUS);
    dx.max(0.).hypot(dy.max(0.)) + dx.max(dy).min(0.) - RADIUS
}

fn icon_at(style: &BadgeStyle, x: f32, y: f32) -> bool {
    if style.icon != CLAPPER {
        return contains((x, y), style.icon);
    }
    let mark = (x + 0.32 * y).rem_euclid(10.);
    if contains((x, y), CLAPPER_TOP) {
        return mark > 3.;
    }
    contains((x, y), CLAPPER) && !(36. ..39.).contains(&y)
}

pub(super) fn composite(canvas: &mut RgbImage, badge: CoverBadge) -> Result<()> {
    let style = BadgeStyle::from(badge);
    let width = style.width as f32;
    let padding = 12;
    let sprite = RgbaImage::from_fn(
        (style.width + 2 * padding) * SCALE,
        (HEIGHT + 2 * padding) * SCALE,
        |px, py| {
            let x = (px as f32 + 0.5) / SCALE as f32 - padding as f32;
            let y = (py as f32 + 0.5) / SCALE as f32 - padding as f32;
            let edge = capsule(x, y, width);
            if edge > 0. {
                let shadow = (1. - capsule(x, y - 4., width).max(0.) / 10.).clamp(0., 1.);
                return Rgba([18, 12, 19, (shadow * shadow * 85.) as u8]);
            }
            let weight = (x / width).clamp(0., 1.);
            let color = if icon_at(&style, x, y - 1.) {
                [255; 3]
            } else if edge >= -1.4 {
                style.border
            } else {
                let shine = if edge >= -2.4 && y < 38. { 0.32 } else { 0. };
                std::array::from_fn(|i| {
                    let base = f32::from(style.start[i]) * (1. - weight)
                        + f32::from(style.end[i]) * weight;
                    (base * (1. - shine) + f32::from(style.border[i]) * shine) as u8
                })
            };
            Rgba([color[0], color[1], color[2], 255])
        },
    );
    let sprite = imageops::resize(
        &sprite,
        style.width + 2 * padding,
        HEIGHT + 2 * padding,
        imageops::FilterType::Triangle,
    );
    for (x, y, pixel) in sprite.enumerate_pixels() {
        blend(
            canvas.get_pixel_mut(ORIGIN.0 - padding + x, ORIGIN.1 - padding + y),
            [pixel[0], pixel[1], pixel[2]],
            pixel[3],
        );
    }

    let mask = image::load_from_memory_with_format(style.mask, image::ImageFormat::Png)
        .map_err(|_| invalid())?
        .to_rgba8();
    let label_x = ORIGIN.0 + 65 + (style.width - 65 - 16 - mask.width()) / 2;
    let label_y = ORIGIN.1 + (HEIGHT - mask.height()) / 2;
    for (x, y, pixel) in mask.enumerate_pixels() {
        blend(
            canvas.get_pixel_mut(label_x + x, label_y + y + 2),
            [0; 3],
            (u16::from(pixel[3]) * 87 / 255) as u8,
        );
    }
    for (x, y, pixel) in mask.enumerate_pixels() {
        blend(
            canvas.get_pixel_mut(label_x + x, label_y + y),
            [255; 3],
            pixel[3],
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::{decode, fullbleed_cover_jpeg, jpeg};
    use super::*;
    use image::Rgb;

    #[test]
    fn all_badges_and_plain_cover_render_full_bleed_at_native_resolution() {
        let input = jpeg(
            &RgbImage::from_fn(1536, 1024, |x, y| {
                Rgb([35 + (x / 20) as u8, 65 + (y / 22) as u8, 138])
            }),
            95,
            true,
        )
        .unwrap();
        let plain = fullbleed_cover_jpeg(&input, None, 3).unwrap();
        let decoded_plain = decode(&plain).unwrap();
        assert_eq!(decoded_plain.dimensions(), (1920, 1080));
        for (x, y) in [
            (0, 0),
            (1919, 0),
            (0, 1079),
            (1919, 1079),
            (960, 0),
            (960, 1079),
        ] {
            assert!(decoded_plain.get_pixel(x, y).0.iter().all(|v| *v > 25));
        }
        // Vertically center the crop. The first and last rows retain symmetric source offsets.
        assert!(decoded_plain.get_pixel(0, 0)[1].abs_diff(69) <= 2);
        assert!(decoded_plain.get_pixel(0, 1079)[1].abs_diff(107) <= 2);
        if let Some(dir) = std::env::var_os("VIDEOBUDDY_LEGACY_BADGE_SAMPLES") {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(std::path::Path::new(&dir).join("none.jpg"), &plain).unwrap();
        }
        for badge in [
            CoverBadge::Hot,
            CoverBadge::ViralZh,
            CoverBadge::OngoingZh,
            CoverBadge::CompleteZh,
            CoverBadge::Full,
            CoverBadge::FullEp,
            CoverBadge::Top1,
            CoverBadge::New,
            CoverBadge::NewZh,
        ] {
            let output = fullbleed_cover_jpeg(&input, Some(badge), 3).unwrap();
            let decoded = decode(&output).unwrap();
            assert_eq!(decoded.dimensions(), (1920, 1080));
            assert!(output.len() < 2 * 1024 * 1024);
            assert_eq!(decoded.get_pixel(5, 5), decoded_plain.get_pixel(5, 5));
            assert!(
                decoded
                    .get_pixel(ORIGIN.0 + 12, ORIGIN.1 + 34)
                    .0
                    .iter()
                    .zip(decoded_plain.get_pixel(ORIGIN.0 + 12, ORIGIN.1 + 34).0)
                    .any(|(a, b)| a.abs_diff(b) > 30)
            );
            let style = BadgeStyle::from(badge);
            let mask = image::load_from_memory(style.mask).unwrap().to_rgba8();
            assert!(mask.width() < style.width - 65 - 16 && mask.height() < HEIGHT - 4);
            if matches!(
                badge,
                CoverBadge::OngoingZh | CoverBadge::CompleteZh | CoverBadge::NewZh
            ) {
                assert!(mask.width() >= 150);
            }
            assert!(
                mask.pixels()
                    .filter(|pixel| (1..255).contains(&pixel[3]))
                    .count()
                    > 100
            );
            if let Some(dir) = std::env::var_os("VIDEOBUDDY_LEGACY_BADGE_SAMPLES") {
                std::fs::write(
                    std::path::Path::new(&dir).join(format!("{badge:?}.jpg")),
                    output,
                )
                .unwrap();
            }
        }
    }
}
