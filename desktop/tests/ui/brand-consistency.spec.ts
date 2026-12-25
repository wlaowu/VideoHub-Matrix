import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

for (const scheme of ['light', 'dark'] as const) {
  for (const signedIn of [true, false]) {
    test(`native logo matches ${signedIn ? 'workspace' : 'login'} in ${scheme}`, async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await installBridge(page, signedIn);
      await page.goto('/');
      const surface = signedIn ? '.sidebar' : '.auth-page .auth-brand-emblem';
      const mark = page.locator(
        signedIn ? `${surface} .brand-mark .brand-loading-mark` : `${surface} .brand-loading-mark`,
      );
      await expect(mark).toBeVisible();
      await expect(mark).toHaveCSS('width', signedIn ? '36px' : '64px');
      await expect(mark).toHaveCSS('height', signedIn ? '36px' : '64px');
      const bounds = await mark.boundingBox();
      if (!bounds) throw new Error('Brand bounds are missing');
      const ui = await mark.screenshot({ path: info.outputPath('brand.png') });
      await info.attach('layout', {
        body: JSON.stringify(
          await mark.evaluate((element) => ({
            mark: element.getBoundingClientRect().toJSON(),
            image: element.querySelector('img')?.getBoundingClientRect().toJSON(),
          })),
        ),
        contentType: 'application/json',
      });
      const native = fs.readFileSync(
        new URL('../../crates/desktop-shell/icons/icon.png', import.meta.url),
      );
      await mark.locator('img').evaluate(async (image, bytes) => {
        if (!(image instanceof HTMLImageElement)) throw new Error('Brand image is required');
        image.src = `data:image/png;base64,${bytes}`;
        await image.decode();
      }, native.toString('base64'));
      const expected = await mark.screenshot({
        path: info.outputPath('native-on-current-surface.png'),
      });
      const difference = await page.evaluate(
        async (sources) => {
          const pixels = async (source: string) => {
            const image = new Image();
            image.src = `data:image/png;base64,${source}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas is required for brand comparison');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, canvas.width, canvas.height).data;
          };
          const [left, right] = await Promise.all(sources.map(pixels));
          if (left.length !== right.length)
            throw new Error('Changing the image shifted the layout');
          let difference = 0;
          for (let i = 0; i < left.length; i += 1) difference += Math.abs(left[i] - right[i]);
          return difference / ((left.length / 4) * 3);
        },
        [ui.toString('base64'), expected.toString('base64')],
      );
      await info.attach('pixel-difference', {
        body: JSON.stringify({ meanChannelDifference: difference }),
        contentType: 'application/json',
      });
      expect(difference, 'UI and native logo geometry/color must be the same').toBeLessThan(3);
      expect(errors).toEqual([]);
    });
  }
}

test('browser favicon has the same complete ICO frames as Windows', () => {
  const icon = fs.readFileSync(
    new URL('../../crates/desktop-shell/icons/icon.ico', import.meta.url),
  );
  expect(fs.readFileSync(new URL('../../apps/web/public/favicon.ico', import.meta.url))).toEqual(
    icon,
  );
  const sizes = Array.from({ length: icon.readUInt16LE(4) }, (_, index) => {
    const entry = 6 + index * 16;
    expect(icon[entry]).toBe(icon[entry + 1]);
    return icon[entry] || 256;
  });
  expect(sizes.sort((a, b) => a - b)).toEqual([16, 24, 32, 48, 64, 256]);
});

test('VideoHub royal sapphire wing-play emblem stays distinct and transparent at small desktop icon sizes', async ({
  page,
}) => {
  await installBridge(page, false);
  await page.goto('/');
  const samples = await page
    .locator('.auth-page .auth-brand-emblem img')
    .evaluate(async (element) => {
      if (!(element instanceof HTMLImageElement)) throw Error('Brand image is required');
      await element.decode();
      return [16, 24, 32, 42, 64, 96, 256].map((size) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) throw Error('Canvas is required');
        context.drawImage(element, 0, 0, size, size);
        const pixel = (x: number, y: number) => [
          ...context.getImageData(Math.floor((x * size) / 256), Math.floor((y * size) / 256), 1, 1)
            .data,
        ];
        const colors = [
          [116, 42],
          [216, 128],
          [116, 214],
          [44, 128],
        ].map(([x, y]) => pixel(x, y));
        return {
          size,
          colors,
          centerGlyph: pixel(156, 128),
          corner: pixel(0, 0)[3],
          wings: [pixel(80, 88), pixel(80, 168)],
          gaps: [pixel(109, 105), pixel(109, 151)],
        };
      });
    });
  for (const { size, colors, centerGlyph, corner, wings, gaps } of samples) {
    expect(corner).toBe(0);
    expect(new Set(colors.map((color) => color.slice(0, 3).join(','))).size).toBe(4);
    for (const color of colors) {
      expect(color[2]).toBeGreaterThan(color[0] + 40);
      expect(color[3]).toBeGreaterThan(200);
    }
    expect(centerGlyph[0]).toBeGreaterThan(220);
    expect(centerGlyph[1]).toBeGreaterThan(220);
    expect(centerGlyph[2]).toBeGreaterThan(230);
    expect(centerGlyph[3]).toBeGreaterThan(240);
    if (size >= 32) {
      for (const [i, wing] of wings.entries()) {
        expect(wing[1] - gaps[i][1], `wing separation at ${size}px`).toBeGreaterThan(65);
      }
    }
  }
});

test('loading shines on the same four panes and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await installBridge(page, false);
  await page.addInitScript(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('Bridge is required');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Invoke is required');
    Reflect.set(bridge, 'invoke', (command: string, args: unknown) =>
      command === 'publisher_snapshot' ? new Promise(() => {}) : invoke(command, args),
    );
  });
  await page.goto('/');
  const brand = page.locator('.auth-loading-brand .brand-loading-mark');
  await expect(brand).toHaveAttribute('data-active', 'true');
  const panes = brand.locator('.brand-loading-tile');
  await expect(panes).toHaveCount(4);
  const source = await brand.locator('img').evaluate((image) => {
    if (!(image instanceof HTMLImageElement)) throw Error('Brand image is required');
    return image.src;
  });
  for (const pane of await panes.all()) {
    await expect(pane).toHaveCSS('animation-name', 'brand-tile-pulse');
    await expect(pane).toHaveCSS('mask-size', '100% 100%');
    expect(await pane.evaluate((element) => getComputedStyle(element).maskImage)).toBe(
      `url("${source}")`,
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const pane of await panes.all()) {
    await expect(pane).toHaveCSS('animation-name', 'none');
    await expect(pane).toHaveCSS('opacity', '0');
  }
});
