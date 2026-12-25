import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

const fontKit = new URL('../apps/shared/font-kit/', import.meta.url);
const output = new URL('../crates/desktop-shell/src/native/images/badge-sprites/', import.meta.url);
const labels = {
  hot: 'HOT!',
  viral_zh: '爆款!',
  ongoing_zh: '全集連載',
  complete_zh: '全集完結',
  full: 'FULL',
  full_ep: 'FULL EP',
  top_1: 'TOP 1',
  new: 'NEW!',
  new_zh: '最新熱播',
};
const origin = 'https://cover-badge.invalid';
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : 'chrome',
});
try {
  const page = await browser.newPage();
  await page.route(`${origin}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><link rel="stylesheet" href="/styles/fonts.css">',
      });
    } else {
      await route.fulfill({ path: fileURLToPath(new URL(path.slice(1), fontKit)) });
    }
  });
  await page.goto(origin);
  const sprites = await page.evaluate(async (labels) => {
    const scale = 4;
    const width = 410,
      height = 190;
    const results = {};
    for (const [key, label] of Object.entries(labels)) {
      const zh = key.endsWith('_zh');
      const fire = key === 'hot' || key === 'viral_zh';
      const crown = key === 'top_1';
      const bolt = key.startsWith('new');
      const film = !fire && !bolt && !crown;
      const font = `${zh ? 700 : 900} 100px "${zh ? 'Noto Sans SC' : 'InterVariable'}"`;
      if (!(await document.fonts.load(font, label)).length)
        throw Error('Missing bundled font for ' + label);
      const large = document.createElement('canvas');
      large.width = width * scale;
      large.height = height * scale;
      const c = large.getContext('2d');
      c.scale(scale, scale);
      c.translate(206, 91);
      c.rotate((-(fire ? 13 : bolt ? 12 : 11) * Math.PI) / 180);
      c.lineJoin = 'round';
      function gradient(x, y, u, v, ...colors) {
        const g = c.createLinearGradient(x, y, u, v);
        colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
        return g;
      }
      function shape(d, paint, stroke, weight) {
        const path = new Path2D(d);
        if (stroke) {
          c.lineWidth = weight;
          c.strokeStyle = stroke;
          c.stroke(path);
        }
        c.fillStyle = paint;
        c.fill(path);
      }
      function star(x, y, r) {
        c.save();
        c.translate(x, y);
        const halo = c.createRadialGradient(0, 0, 0, 0, 0, r);
        halo.addColorStop(0, '#ffffff');
        halo.addColorStop(0.3, '#ffec80aa');
        halo.addColorStop(1, '#ffc44400');
        c.fillStyle = halo;
        c.fillRect(-r, -r, 2 * r, 2 * r);
        c.scale(r / 20, r / 20);
        shape('M0 -20 Q1 -2 4 -1 L24 0 Q2 1 1 4 L0 21 Q-1 2 -4 1 L-23 0 Q-1 -1 0 -20', '#fff');
        c.restore();
      }
      const palette = fire
        ? ['#ffd166', '#ff5400', '#d90429', '#95021a']
        : crown
          ? ['#696267', '#262532', '#080912', '#302437']
          : bolt
            ? ['#55ffec', '#34d399', '#059669', '#064e3b']
            : key === 'complete_zh'
              ? ['#ffce89', '#fb7185', '#e11d48', '#881337']
              : ['#b5f6ff', '#60a5fa', '#2563eb', '#1e1b4b'];
      const metal = gradient(
        -165,
        0,
        155,
        40,
        '#c46715',
        '#fff9bf',
        '#ffa61b',
        '#fffbd6',
        '#efa82e',
        '#fff',
        '#bd6316',
        '#ffec84',
      );
      const gold = gradient(0, -51, 0, 32, '#fffde3', '#ffca32', '#fff9a5', '#d57608', '#ffed63');
      const ink = fire ? '#45040d' : bolt ? '#021c1b' : '#0a0617';
      const body = gradient(0, -50, 6, 44, ...palette);
      const rim = bolt ? '#abfff7' : metal;
      c.save();
      c.shadowColor = fire ? '#39000ff5' : '#05051fee';
      c.shadowBlur = 6 * scale;
      c.shadowOffsetY = 5 * scale;
      const plate =
        'M-151 -41 L168 -41 L141 10 L161 6 L133 43 L-158 43 L-136 12 L-176 15 L-142 -19 L-164 -20 Z';
      shape(plate, ink, ink, 6);
      c.restore();
      shape(plate, body, rim, 5);
      c.save();
      c.clip(new Path2D(plate));
      shape('M-175 -38 H171 L150 -13 L-175 2Z', gradient(0, -40, 0, 0, '#ffffff00', '#ffffff5c'));
      for (let x = -140; x < 180; x += 73)
        shape(`M${x} -48 h18 l-59 100 h-18Z m25 0 h4 l-59 100 h-4Z`, '#ffffff25');
      shape('M-175 35 H150 L165 22 L156 40 H-175 Z M-172 -36 H164 L162 -34 H-172 Z', rim);
      if (film) {
        for (let i = -153; i <= 146; i += 13) {
          c.fillStyle = '#fff9e5';
          c.fillRect(i, -33, 8, 4);
          c.fillRect(i, 29, 8, 4);
        }
      }
      c.restore();
      shape('M-186 28 L-91 18 L-152 31Z M-161 54 L46 43 L-124 49Z M125 37 L180 -19 L151 27Z', body);
      if (fire) {
        const flare =
          'M-98 39 C-132 53 -183 35 -175 -25 Q-168 -10 -153 -11 C-165 -35 -149 -56 -170 -84 C-150 -78 -116 -61 -116 -28 Q-99 -35 -106 -58 Q-65 -17 -98 39Z';
        shape(
          flare,
          gradient(-150, -76, -120, 40, '#ffdb35', '#ff5b00', '#ff2200', '#be0014'),
          '#ffb011',
          3,
        );
        shape(
          'M-121 34 Q-165 35 -167 -7 Q-154 9 -135 1 Q-149 -11 -143 -54 Q-121 -29 -126 -10 L-112 -20 L-100 18Z',
          gold,
        );
        shape('M-123 31 Q-151 27 -144 10 L-130 14 L-131 -11 L-107 21Z', '#fffede');
        for (const [x, y, r] of [
          [-176, -51, 5],
          [-111, -78, 4],
          [-84, -54, 3],
          [-61, -52, 2],
          [157, 35, 5],
          [176, 14, 3],
          [-185, -19, 3],
        ]) {
          shape(`M${x} ${y} l${r * 2} ${r * 3} l-${r * 2} -2Z`, '#ffef57', '#ff6500', 2);
        }
      } else if (crown) {
        c.save();
        c.translate(-125, -47);
        c.rotate(-0.24);
        const crownPath =
          'M-40 -28 L-20 -7 L-19 -33 L-6 -13 L4 -43 L12 -13 L30 -32 L25 -5 L47 -23 L29 19 H-30Z';
        shape(
          crownPath,
          gradient(0, -34, 0, 20, '#fffac9', '#ffaf0b', '#fffba3', '#ffad0e', '#be5100'),
          ink,
          7,
        );
        shape(crownPath, '#0000', '#ffdc67', 3);
        shape(
          'M-35 -17 L-16 1 L-10 11 H-27 Z M3 -36 L3 8 L-8 -5Z M42 -17 L27 11 L14 11Z',
          '#ab4204',
        );
        shape('M-30 14 H29 L27 22 H-28Z', metal, '#fff3a7', 2);
        shape('M3 -8 L10 0 L3 9 L-4 0Z', '#ea1136', '#fffdca', 2);
        star(5, -41, 15);
        c.restore();
      } else if (bolt) {
        c.save();
        c.translate(zh ? -23 : 0, 0);
        const flash = 'M-133 -68 L-89 -68 L-130 -13 L-99 -13 L-171 45 L-148 3 L-175 3Z';
        shape(flash, gold, ink, 8);
        shape(flash, '#0000', '#fff59c', 3);
        shape('M-130 -65 L-93 -65 L-160 -5Z', '#fffeba');
        star(-126, -63, 16);
        c.restore();
      } else {
        shape('M-186 -39 L-163 -39 L-176 -24 H-192 Z M-174 -48 L-129 -55 L-143 -48Z', metal);
        star(-141, -40, 19);
      }

      // Fit optical ink bounds, so Chinese and Latin share the same baseline envelope.
      c.save();
      c.translate(fire ? 23 : bolt && !zh ? 20 : crown ? 12 : 0, -4);
      c.transform(1, 0, -0.16, 1, 0, 0);
      c.font = font;
      c.letterSpacing = zh ? '0px' : '4px';
      const m = c.measureText(label);
      const x = (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2;
      const y = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      c.scale(
        (fire ? 225 : bolt && !zh ? 230 : crown ? 245 : 268) /
          (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
        (zh && label.length === 4 ? 61 : 69) /
          (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent),
      );
      function outline(color, width, dy) {
        c.strokeStyle = color;
        c.lineWidth = width;
        c.strokeText(label, x, y + dy);
      }
      const edge = zh ? 11 : 13;
      for (let z = 8; z >= 0; z -= 2) outline(ink, edge + 4, z);
      outline(fire ? '#ff3908' : crown ? '#99530b' : bolt ? '#007760' : '#2852ac', edge - 4, 1);
      outline('#fffad9', zh ? 2 : 3, -1);
      c.fillStyle = crown
        ? gradient(0, -36, 0, 38, '#fffde4', '#ffe479', '#ffa609', '#ffec6e', '#fff9c5', '#ed910b')
        : gradient(0, -38, 0, 42, '#fff', '#fff', '#fffefa', '#ffe292', '#fffbd5');
      c.fillText(label, x, y);
      c.restore();
      star(114, -39, 17);
      star(67, 42, 13);
      if (fire) star(-73, -31, 15);
      if (bolt) star(-70, 41, 14);
      const small = document.createElement('canvas');
      small.width = width;
      small.height = height;
      const dest = small.getContext('2d');
      dest.imageSmoothingQuality = 'high';
      dest.drawImage(large, 0, 0, width, height);
      const pixels = dest.getImageData(0, 0, width, height).data;
      let left = width,
        top = height,
        right = 0,
        bottom = 0;
      for (let i = 0; i < width * height; i++) {
        if (!pixels[i * 4 + 3]) continue;
        const x = i % width,
          y = Math.floor(i / width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      results[key] = { bounds: [left, top, right, bottom], png: small.toDataURL().split(',')[1] };
    }
    return results;
  }, labels);
  await mkdir(output, { recursive: true });
  for (const [key, { bounds, png }] of Object.entries(sprites)) {
    console.log(key, bounds);
    if (bounds[0] <= 0 || bounds[1] <= 0 || bounds[2] >= 409 || bounds[3] >= 189)
      throw Error('Clipped badge ' + key);
    await writeFile(new URL(key + '.png', output), Buffer.from(png, 'base64'));
  }
} finally {
  await browser.close();
}
