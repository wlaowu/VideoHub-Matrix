import { useEffect, useState } from 'react';

export function useSidebarNavigation() {
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [choice, setChoice] = useState<boolean | null>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const change = (event: MediaQueryListEvent) => setCompact(event.matches);
    setCompact(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const collapsed = choice ?? compact;
  return { collapsed, toggle: () => setChoice(!collapsed) };
}
