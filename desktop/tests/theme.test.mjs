import assert from 'node:assert/strict';
import test from 'node:test';
import { activateTheme, chooseTheme, currentTheme } from '../apps/web/src/theme.ts';

function browser(t, initial, blocked = false) {
  const media = new EventTarget();
  media.matches = false;
  const dataset = {};
  const meta = {};
  const values = new Map([['videohub-matrix.ui-theme', initial]]);
  globalThis.window = {
    matchMedia: () => media,
    get localStorage() {
      if (blocked) throw new Error('access blocked');
      return { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
    },
  };
  globalThis.document = { documentElement: { dataset }, querySelector: () => meta };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  function preferDark(dark) {
    media.matches = dark;
    media.dispatchEvent(new Event('change'));
  }
  return { dataset, meta, preferDark };
}

test('主题跟随系统变化，显式选择优先，卸载释放监听', (t) => {
  const { dataset, preferDark } = browser(t, 'unknown');
  const dispose = activateTheme();
  assert.deepEqual(currentTheme(), { choice: 'system', saved: true });
  assert.deepEqual(dataset, { theme: 'light' });
  preferDark(true);
  assert.deepEqual(dataset, { theme: 'dark' });
  chooseTheme('light');
  preferDark(false);
  preferDark(true);
  assert.deepEqual(dataset, { theme: 'light' });
  chooseTheme('system');
  assert.deepEqual(dataset, { theme: 'dark' });
  dispose();
  preferDark(false);
  assert.deepEqual(dataset, { theme: 'dark' });
});

test('高对比选择可重新载入，切换曜石后清除高对比属性', (t) => {
  const { dataset, meta } = browser(t, 'light');
  const dispose = activateTheme();
  assert.deepEqual(chooseTheme('contrast'), { choice: 'contrast', saved: true });
  assert.deepEqual(dataset, { theme: 'dark', contrast: 'high' });
  const deepColor = meta.content;
  dispose();
  t.after(activateTheme());
  assert.equal(currentTheme().choice, 'contrast');
  chooseTheme('dark');
  assert.deepEqual(dataset, { theme: 'dark' });
  assert.notEqual(meta.content, deepColor);
});

test('偏好存储受限时仍能手动切换，系统变化不覆盖本次选择', (t) => {
  const { dataset, preferDark } = browser(t, 'dark', true);
  t.after(activateTheme());
  assert.deepEqual(dataset, { theme: 'light' });
  assert.deepEqual(chooseTheme('contrast'), { choice: 'contrast', saved: false });
  preferDark(true);
  preferDark(false);
  assert.deepEqual(dataset, { theme: 'dark', contrast: 'high' });
});
