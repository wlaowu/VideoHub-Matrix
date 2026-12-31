// For screenshot comparisons use a single raster worker so CSS corners and text
// are antialiased consistently at tile boundaries. Functional runs use the browser defaults.
export const rasterFlags = [
  '--disable-gpu-rasterization',
  '--disable-partial-raster',
  '--num-raster-threads=1',
];

// A focused follow-up for axe's inconclusive text on top of an SVG, sticky header
// or translucent overlay. Only evaluate opaque text over flat, verified layers.
export async function checkTextContrast(locator) {
  const result = await locator.evaluateAll((elements) => {
    const read = (cssColor) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = cssColor;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const light = ([red, green, blue]) =>
      [red, green, blue].reduce((n, c, i) => {
        const v = c / 255;
        return (
          n +
          [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        );
      }, 0);
    return elements.map((el) => {
      const color = getComputedStyle(el).color;
      const fg = read(color);
      const rect = el.getBoundingClientRect();
      const atCenter = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      if (!atCenter || (!el.contains(atCenter) && !atCenter.contains(el)))
        throw Error('check text occlusion');
      for (let p = el; p; p = p.parentElement) {
        const css = getComputedStyle(p);
        if (css.backgroundImage !== 'none' || Number(css.opacity) !== 1) break;
        const bg = read(css.backgroundColor);
        if (!bg[3]) continue;
        if (bg[3] !== 255 || fg[3] !== 255) break;
        const a = light(fg),
          b = light(bg);
        return {
          node: el.tagName,
          color,
          background: css.backgroundColor,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      }
      throw Error('contrast requires manual review');
    });
  });
  if (!result.length || result.some((item) => item.ratio < 4.5))
    throw Error('text contrast ' + JSON.stringify(result));
  return result;
}
