// RGB adaptation of Pillow 13's Resample.c / Reduce.c semantics.
// Copyright notices and MIT-CMU terms: tools/licenses/Pillow-13.0.0.txt.
// Keep fixed-point rounding and pass ordering: these pixels enter persisted request fingerprints.
use image::{Rgb, RgbImage};

#[derive(Clone, Copy)]
pub(super) enum Filter {
    Bicubic,
    Lanczos,
}
impl Filter {
    fn support(self) -> f64 {
        match self {
            Self::Bicubic => 2.0,
            Self::Lanczos => 3.0,
        }
    }
    fn sample(self, x: f64) -> f64 {
        match self {
            Self::Bicubic => {
                let x = x.abs();
                if x < 1.0 {
                    (1.5 * x - 2.5) * x * x + 1.0
                } else if x < 2.0 {
                    (((x - 5.0) * x + 8.0) * x - 4.0) * -0.5
                } else {
                    0.0
                }
            }
            Self::Lanczos => {
                let sinc = |x: f64| {
                    if x == 0.0 {
                        1.0
                    } else {
                        let x = x * std::f64::consts::PI;
                        x.sin() / x
                    }
                };
                if (-3.0..3.0).contains(&x) {
                    sinc(x) * sinc(x / 3.0)
                } else {
                    0.0
                }
            }
        }
    }
}
fn coefficients(
    input: u32,
    extent: (f64, f64),
    output: u32,
    filter: Filter,
) -> Vec<(u32, Vec<i32>)> {
    // Pillow's box is float32 before the double-precision coefficient calculation.
    let start = f64::from(extent.0 as f32);
    let scale = (f64::from(extent.1 as f32) - start) / f64::from(output);
    let filter_scale = scale.max(1.0);
    let support = filter.support() * filter_scale;
    let inverse = 1.0 / filter_scale;
    (0..output)
        .map(|position| {
            let center = start + (f64::from(position) + 0.5) * scale;
            let start = ((center - support + 0.5) as i64).max(0) as u32;
            let end = ((center + support + 0.5) as u32).min(input);
            let mut weights: Vec<f64> = (start..end)
                .map(|i| filter.sample((f64::from(i) - center + 0.5) * inverse))
                .collect();
            let sum: f64 = weights.iter().sum();
            if sum != 0.0 {
                for weight in &mut weights {
                    *weight /= sum;
                }
            }
            let fixed = weights
                .into_iter()
                .map(|w| (w * 4_194_304.0 + if w < 0.0 { -0.5 } else { 0.5 }) as i32)
                .collect();
            (start, fixed)
        })
        .collect()
}
fn pass(
    input: &RgbImage,
    output: u32,
    extent: (f64, f64),
    horizontal: bool,
    filter: Filter,
) -> RgbImage {
    let source = if horizontal {
        input.width()
    } else {
        input.height()
    };
    if source == output && extent == (0.0, f64::from(output)) {
        return input.clone();
    }
    let weights = coefficients(source, extent, output, filter);
    let (width, height) = if horizontal {
        (output, input.height())
    } else {
        (input.width(), output)
    };
    RgbImage::from_fn(width, height, |x, y| {
        let (start, weights) = &weights[if horizontal { x } else { y } as usize];
        let mut sum = [2_097_152i64; 3];
        for (offset, weight) in weights.iter().enumerate() {
            let pixel = if horizontal {
                input.get_pixel(start + offset as u32, y)
            } else {
                input.get_pixel(x, start + offset as u32)
            };
            for channel in 0..3 {
                sum[channel] += i64::from(pixel[channel]) * i64::from(*weight);
            }
        }
        Rgb(sum.map(|value| (value >> 22).clamp(0, 255) as u8))
    })
}
pub(super) fn resize(
    input: RgbImage,
    size: (u32, u32),
    extent: (f64, f64),
    filter: Filter,
) -> RgbImage {
    resize_box(input, size, (0.0, 0.0, extent.0, extent.1), filter)
}
pub(super) fn resize_box(
    input: RgbImage,
    size: (u32, u32),
    bounds: (f64, f64, f64, f64),
    filter: Filter,
) -> RgbImage {
    let dy = i64::from(input.height()) - i64::from(size.1);
    let dx = i64::from(input.width()) - i64::from(size.0);
    if dy > 0 && dy > dx * 2 {
        pass(
            &pass(&input, size.1, (bounds.1, bounds.3), false, filter),
            size.0,
            (bounds.0, bounds.2),
            true,
            filter,
        )
    } else {
        pass(
            &pass(&input, size.0, (bounds.0, bounds.2), true, filter),
            size.1,
            (bounds.1, bounds.3),
            false,
            filter,
        )
    }
}
pub(super) fn reduce(input: RgbImage, factor: (u32, u32)) -> RgbImage {
    if factor == (1, 1) {
        return input;
    }
    RgbImage::from_fn(
        input.width().div_ceil(factor.0),
        input.height().div_ceil(factor.1),
        |x, y| {
            let x0 = x * factor.0;
            let y0 = y * factor.1;
            let x1 = (x0 + factor.0).min(input.width());
            let y1 = (y0 + factor.1).min(input.height());
            let count = (x1 - x0) * (y1 - y0);
            let mut sums = [count / 2; 3];
            for yy in y0..y1 {
                for xx in x0..x1 {
                    for (channel, sum) in sums.iter_mut().enumerate() {
                        *sum += u32::from(input.get_pixel(xx, yy)[channel]);
                    }
                }
            }
            let multiplier = (4_294_967_296f32 / (256 * count) as f32) as u32;
            Rgb(sums.map(|sum| ((u64::from(sum) * u64::from(multiplier)) >> 24) as u8))
        },
    )
}
