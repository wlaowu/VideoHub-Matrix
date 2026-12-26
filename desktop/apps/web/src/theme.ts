export const themeChoices = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色柔和' },
  { value: 'dark', label: '深色曜石' },
  { value: 'contrast', label: '深海蓝高对比' },
] as const;

type ThemeChoice = (typeof themeChoices)[number]['value'];
const storageKey = 'videohub-matrix.ui-theme';
const darkQuery = '(prefers-color-scheme: dark)';
let theme: { choice: ThemeChoice; saved: boolean } = { choice: 'system', saved: true };

function readChoice(): ThemeChoice {
  try {
    const value = window.localStorage.getItem(storageKey);
    return themeChoices.find((item) => item.value === value)?.value ?? 'system';
  } catch {
    return 'system';
  }
}

function applyTheme(systemDark: boolean) {
  const { choice } = theme;
  const dark = choice === 'contrast' || choice === 'dark' || (choice === 'system' && systemDark);
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  if (choice === 'contrast') root.dataset.contrast = 'high';
  else delete root.dataset.contrast;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = choice === 'contrast' ? '#03152b' : dark ? '#0d121d' : '#eff2f8';
}

export function activateTheme() {
  const media = window.matchMedia(darkQuery);
  theme = { choice: readChoice(), saved: true };
  const sync = () => applyTheme(media.matches);
  sync();
  media.addEventListener('change', sync);
  return () => media.removeEventListener('change', sync);
}

export function currentTheme() {
  return theme;
}

export function chooseTheme(value: string) {
  const choice = themeChoices.find((item) => item.value === value)?.value;
  if (!choice) return theme;
  let saved = true;
  try {
    window.localStorage.setItem(storageKey, choice);
  } catch {
    saved = false;
  }
  theme = { choice, saved };
  applyTheme(window.matchMedia(darkQuery).matches);
  return theme;
}
