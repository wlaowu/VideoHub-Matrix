import { useEffect, useState } from 'react';

type DesktopRailTone = 'soft' | 'contrast';

function readRailTone(): DesktopRailTone {
  try {
    return localStorage.getItem('vb-desktop-rail-tone') === 'contrast' ? 'contrast' : 'soft';
  } catch {
    return 'soft';
  }
}

export function useAppearancePreferences() {
  const [railTone] = useState(readRailTone);
  useEffect(() => {
    document.documentElement.dataset.font = 'precision';
  }, []);
  return { railTone };
}
