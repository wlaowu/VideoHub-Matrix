// V7 and V8. Geometry is expressed in native 1536 × 1024 coordinates.
// An edge of a building can span a whole row. Look for local clusters of
// corners across neighbouring rows, not the total number of busy tiles.
use super::{RgbImage, resample};
use image::imageops::{FilterType, blur, replace, resize};

const H: u32 = 864;
const MAX: u32 = 1024 - H;
const CENTER: u32 = MAX / 2;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
struct Frame {
    y: u32,
    height: u32,
}
impl Frame {
    fn width(self) -> u32 {
        (1536 * 1080 + self.height / 2) / self.height
    }
    fn mode(self) -> &'static str {
        match (self.height, self.y) {
            (H, CENTER) => "center",
            (H, _) => "shift",
            (1024, _) => "fit",
            _ => "inset",
        }
    }
}
fn distance(a: &[u8], b: &[u8]) -> u16 {
    u16::from(a[0].abs_diff(b[0])) + u16::from(a[1].abs_diff(b[1])) + u16::from(a[2].abs_diff(b[2]))
}

#[derive(Default, Clone, Copy)]
struct Row {
    important: bool,
    badge: bool,
    duration: bool,
}

fn inspect(source: &RgbImage, y: u32, layout: &str) -> Row {
    let mut corners = [0u16; 16];
    let mut hard = [0u16; 16];
    let mut left = 0;
    let mut right = 0;
    let y2 = if y >= 1020 { y - 4 } else { y + 4 };
    for x in (0..1532).step_by(2) {
        let a = &source.get_pixel(x, y).0;
        let dx = distance(a, &source.get_pixel(x + 4, y).0);
        let dy = distance(a, &source.get_pixel(x, y2).0);
        if dx > 210 {
            left += u32::from(x < 336);
            right += u32::from(x >= 1200);
        }
        if !(72..1464).contains(&x) {
            continue;
        }
        let k = x as usize / 96;
        if dx.min(dy) >= 120 && dx.max(dy) >= 240 {
            corners[k] += 1;
        }
        if dx >= 390 {
            hard[k] += 1;
        }
    }
    let high = corners.iter().sum::<u16>() >= 14;
    let repeated =
        hard.iter().filter(|&&n| n >= 5).count() >= 12 && corners.iter().sum::<u16>() < 6;
    let local = (0..15).any(|i| {
        let lettering = match layout {
            "vertical" => i >= 8,
            "upper" => y < 200,
            "left" => i < 8,
            "right" => i >= 7,
            _ => y >= 824,
        };
        let strong = hard[i] + hard[i + 1];
        let detail = corners[i] + corners[i + 1];
        // A narrow glyph may be only a few tiles wide. Test both a compact
        // high-contrast stroke pattern and corners (including saturated ink).
        strong >= if lettering { 8 } else { 14 } || detail >= if lettering { 8 } else { 10 }
    });
    Row {
        important: high || (local && !repeated),
        badge: left >= 6,
        duration: right >= 6,
    }
}

fn choose(rows: &[Row; 1024], badge: bool) -> Frame {
    // Reject isolated glints. Retain a detached second line even if the
    // intended cut falls in a quiet interline gap.
    let depth = |bottom: bool| {
        let index = |i: usize| if bottom { 1023 - i } else { i };
        (0..172)
            .find(|&i| {
                rows[index(i)].important
                    && (1..8).filter(|j| rows[index(i + j)].important).count() >= 4
            })
            .unwrap_or(172) as u32
    };
    let top = depth(false);
    let bottom = depth(true);
    let min = MAX.saturating_sub(bottom);
    let max = top.min(MAX);
    // Precompute the first conflict in each direction. No pixel rescans
    // when trying the remaining positions after an overlay collision.
    let upper = if badge {
        (CENTER + 152..MAX + 152)
            .find(|&i| rows[i as usize].badge)
            .map_or(MAX, |i| i - 152)
    } else {
        MAX
    };
    let lower = (726..CENTER + 726)
        .rev()
        .find(|&i| rows[i as usize].duration)
        .map_or(0, |i| i + 1 - 726);
    let best = (0..=MAX)
        .filter(|y| (min..=max).contains(y) && (lower..=upper).contains(y))
        .min_by_key(|&y| {
            let breathing = (top - y).min(bottom - (MAX - y));
            (12u32.saturating_sub(breathing), y.abs_diff(CENTER))
        });
    if let Some(y) = best {
        return Frame { y, height: H };
    }
    // Preserve the necessary interval plus breathing room, including the
    // original overlay clearance. Shrink uniformly only as much as required.
    // When both limits are already near the outer edges, faint hair
    // tips and decorative tails can extend past the last strong cluster.
    if top < 36 && bottom < 80 {
        return Frame { y: 0, height: 1024 };
    }
    let y = top.saturating_sub(12).min(upper);
    let end = 1024 - bottom.saturating_sub(12).min(MAX - lower);
    Frame { y, height: end - y }
}

// A smooth dark silhouette against the sky can lack both corners and
// vertical strokes. Require a broad transition with sustained depth, so
// isolated window mullions, highlights and strands do not move the crop.
fn silhouette(source: &RgbImage, y: u32) -> bool {
    let intensity = |x, row| {
        source
            .get_pixel(x, row)
            .0
            .into_iter()
            .map(u16::from)
            .sum::<u16>()
    };
    let mut window = 0u64;
    for x in (156..1380).step_by(2) {
        let dark = intensity(x, y.saturating_sub(10)) > 336
            && [5, 16, 27].iter().all(|dy| intensity(x, y + dy) < 276);
        window = ((window << 1) | u64::from(dark)) & ((1 << 36) - 1);
        // A roof or flat horizon spanning the frame lacks a bright flank.
        if window.count_ones() >= 21
            && (intensity(x - 156, y + 27) > 336 || intensity(x + 84, y + 27) > 336)
        {
            return true;
        }
    }
    false
}

fn frame(source: &RgbImage, badge: bool, layout: &str) -> Frame {
    let mut rows = [Row::default(); 1024];
    for y in (0..312).chain(726..1024) {
        rows[y] = inspect(source, y as u32, layout);
    }
    let plan = choose(&rows, badge);
    if plan.y == 0 {
        return plan;
    }
    // The first visible corner can sit well below the cap of a rounded
    // letter. Preserve the original edge for upper titles close to it.
    if layout == "upper" && plan.y < 36 {
        return Frame {
            y: 0,
            height: plan.y + plan.height,
        };
    }
    // Expand only above the original frame when moving it would trade
    // a clipped crown for a clipped underline or a duration collision.
    let Some(edge) = (0..plan.y + 8).find(|&y| silhouette(source, y)) else {
        return plan;
    };
    let y = edge.saturating_sub(10);
    let end = plan.y + plan.height;
    if rows[(y + H - 12) as usize..end as usize]
        .iter()
        .any(|r| r.important)
        || rows[(y + 726) as usize..(plan.y + 726) as usize]
            .iter()
            .any(|r| r.duration)
        || layout == "lower"
    {
        return Frame { y, height: end - y };
    }
    Frame { y, height: H }
}

fn compose(source: RgbImage, frame: Frame) -> RgbImage {
    let width = frame.width();
    let fitted = resample::resize_box(
        source,
        (width, 1080),
        (0., frame.y.into(), 1536., (frame.y + frame.height).into()),
        resample::Filter::Lanczos,
    );
    if width == 1920 {
        return fitted;
    }
    let left = (1920 - width) / 2;
    let mut output = RgbImage::new(1920, 1080);
    replace(&mut output, &fitted, left.into(), 0);
    // Extend local edge colours only into missing columns. The central
    // image, including both outermost source columns, stays fully opaque.
    for (reverse, extra) in [(false, left), (true, 1920 - width - left)] {
        if extra == 0 {
            continue;
        }
        let edge = if reverse { width - 1 } else { 0 };
        // Diffuse along both axes at increasing radii. Repeating a single
        // blurred column produces horizontal stripes on lace or city lights.
        let strip =
            image::imageops::crop_imm(&fitted, if reverse { width - 192 } else { 0 }, 0, 192, 1080);
        let small = resize(&strip.to_image(), 32, 180, FilterType::Triangle);
        let layers = [1.5, 5., 14., 26.]
            .map(|radius| resize(&blur(&small, radius), 96, 1080, FilterType::Triangle));
        for i in 0..extra {
            let x = if reverse { 95 - i / 2 } else { i / 2 };
            let (level, t) = match i {
                0..=12 => (0, f64::from(i + 1) / 13.),
                13..=38 => (1, f64::from(i - 12) / 26.),
                39..=90 => (2, f64::from(i - 38) / 52.),
                _ => (3, f64::from(i - 90) / 60.),
            };
            let opacity = (255. * t * (2. - t)).round() as u8;
            for y in 0..1080 {
                let mut pixel = if level == 0 {
                    *fitted.get_pixel(edge, y)
                } else {
                    *layers[level - 1].get_pixel(x, y)
                };
                super::blend(&mut pixel, layers[level].get_pixel(x, y).0, opacity);
                output.put_pixel(
                    if reverse {
                        left + width + i
                    } else {
                        left - 1 - i
                    },
                    y,
                    pixel,
                );
            }
        }
    }
    output
}

pub(super) fn render(source: RgbImage, badge: bool, layout: &str, version: u32) -> RgbImage {
    let plan = frame(&source, badge, layout);
    let mut event = crate::diagnostics::Event::new("publisher", "cover_framing");
    event.data = serde_json::json!({"version":version,"mode":plan.mode(),"top":plan.y,"height":plan.height,"padding":1920-plan.width(),"badge":badge});
    crate::diagnostics::emit(event);
    compose(source, plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;
    fn stripes(top: u32, end: u32, width: u32) -> RgbImage {
        RgbImage::from_fn(1536, 1024, |x, y| {
            if (1024..1024 + width).contains(&x)
                && x % 16 < 8
                && ((top..top + 14).contains(&y) || (end - 14..end).contains(&y))
            {
                Rgb([250, 245, 30])
            } else {
                Rgb([15, 14, 11])
            }
        })
    }
    #[test]
    fn v8_preserves_v7_framing_and_badges_when_strokes_extend_beyond_center_crop() {
        use super::super::{CoverBadge, compose_cover, decode};
        let mut raw = std::io::Cursor::new(Vec::new());
        stripes(160, 988, 76)
            .write_to(&mut raw, image::ImageFormat::Png)
            .unwrap();
        for badge in [None, Some(CoverBadge::Hot)] {
            let v8 = compose_cover(raw.get_ref(), badge, 8, "vertical").unwrap();
            assert_eq!(
                v8,
                compose_cover(raw.get_ref(), badge, 7, "vertical").unwrap()
            );
            let image = decode(&v8).unwrap();
            assert_eq!(image.dimensions(), (1920, 1080));
            assert!(
                image
                    .rows()
                    .skip(1000)
                    .flatten()
                    .any(|pixel| pixel[0] > 200 && pixel[1] > 200)
            );
        }
    }

    #[test]
    fn v7_window_preserves_thin_strokes_and_searches_past_badge() {
        let mut rows = [Row::default(); 1024];
        for i in (160..176).chain(934..950) {
            rows[i].important = true
        }
        for row in &mut rows[244..270] {
            row.badge = true
        }
        assert_eq!(choose(&rows, false), Frame { y: 98, height: 864 });
        assert_eq!(choose(&rows, true), Frame { y: 92, height: 864 });
        let mut reverse = [Row::default(); 1024];
        for i in (74..90).chain(848..864) {
            reverse[i].important = true
        }
        reverse[792].duration = true;
        assert_eq!(choose(&reverse, false), Frame { y: 67, height: 864 });
        for (top, bottom) in [(120, 820), (30, 870), (160, 988), (30, 910), (0, 1024)] {
            let plan = frame(&stripes(top, bottom, 76), true, "vertical");
            assert!(plan.y <= top && plan.y + plan.height >= bottom, "{plan:?}");
            if bottom - top <= 864 {
                assert_eq!(plan.height, 864)
            }
            if bottom - top == 880 {
                assert!(plan.width() > 1800 && plan.width() < 1920)
            }
        }
    }
    #[test]
    fn v7_protects_smooth_crowns_above_lower_titles() {
        let mut scene = stripes(150, 910, 130);
        for y in 0..135 {
            for x in 620..920 {
                let d = i64::from(x) - 770;
                let value = if d * d / 480 + 42 <= i64::from(y) {
                    30
                } else {
                    180
                };
                scene.put_pixel(x, y, Rgb([value; 3]));
            }
        }
        let plan = frame(&scene, true, "lower");
        assert!(plan.y < 42 && plan.y + plan.height >= 910, "{plan:?}");
    }

    #[test]
    fn v7_keeps_top_margin_on_rounded_upper_letters() {
        let scene = stripes(24, 914, 164);
        let plan = frame(&scene, false, "upper");
        assert_eq!(plan.y, 0);
        assert!(plan.height >= 914);
    }

    #[test]
    fn v7_padding_never_overwrites_either_edge() {
        let raw = RgbImage::from_fn(1536, 1024, |x, y| Rgb([x as u8, y as u8, (x + y) as u8]));
        for height in [880, 901, 1024] {
            let plan = Frame { y: 0, height };
            let width = plan.width();
            let expected = resample::resize_box(
                raw.clone(),
                (width, 1080),
                (0., 0., 1536., height.into()),
                resample::Filter::Lanczos,
            );
            let actual = compose(raw.clone(), plan);
            assert_eq!(
                image::imageops::crop_imm(&actual, (1920 - width) / 2, 0, width, 1080).to_image(),
                expected
            );
        }
    }
    #[test]
    fn v7_architecture_and_petals_do_not_force_fit() {
        let mut clean = stripes(120, 821, 200);
        for y in 0..70 {
            for x in 96..1440 {
                if x % 48 < 5 {
                    clean.put_pixel(x, y, Rgb([255; 3]))
                }
            }
        }
        assert_eq!(frame(&clean, true, "lower"), Frame { y: 80, height: H });
        let Some(dir) = std::env::var_os("VIDEOBUDDY_V7_SAMPLES") else {
            return;
        };
        use super::super::{CoverBadge, compose_cover, decode};
        let dir = std::path::Path::new(&dir);
        let mut clean = stripes(120, 821, 200);
        for name in ["C2", "E4"] {
            let bytes = std::fs::read(dir.join(format!("{name}.png"))).unwrap();
            let raw = decode(&bytes).unwrap();
            for y in 0..1024 {
                for x in 0..1536 {
                    if (name == "C2"
                        && y < 70
                        && ((96..655).contains(&x) || (952..1440).contains(&x)))
                        || (name == "E4" && y >= 1000)
                    {
                        clean.put_pixel(x, y, *raw.get_pixel(x, y))
                    }
                }
            }
            let plan = frame(&raw, true, "lower");
            println!("{name} {plan:?} width={}", plan.width());
            assert!(plan.y <= 8 && plan.y + plan.height >= 1000);
            let out = compose_cover(&bytes, Some(CoverBadge::Hot), 7, "lower").unwrap();
            assert_eq!(decode(&out).unwrap().dimensions(), (1920, 1080));
            assert!(out.len() <= 2 * 1024 * 1024);
            std::fs::write(dir.join(format!("{name}.jpg")), out).unwrap();
        }
        assert_eq!(frame(&clean, true, "lower"), Frame { y: 80, height: H });
    }
}
