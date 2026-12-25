import { useLayoutEffect, useState } from 'react';

// Read the same empty auto-fill grid that lays out the cards. Its width follows
// the content container, including sidebar changes, before any page is fetched.
export function useChannelPagination(active: boolean, gallery: boolean, scope: string) {
  const [element, measureRef] = useState<HTMLDivElement | null>(null);
  const [measurement, setMeasurement] = useState<{
    element: HTMLDivElement | null;
    columns: number;
  }>({ element: null, columns: 0 });
  useLayoutEffect(() => {
    if (!active || !element) return;
    const measure = () => {
      const columns = getComputedStyle(element).gridTemplateColumns.match(/[\d.]+px/g)?.length ?? 0;
      if (!columns) return;
      setMeasurement((previous) =>
        previous.element === element && previous.columns === columns
          ? previous
          : { element, columns },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, element]);
  const ready = !gallery || (measurement.element === element && measurement.columns > 0);
  const pageSize =
    gallery && measurement.columns
      ? Math.min(100, measurement.columns * Math.ceil(20 / measurement.columns))
      : 20;
  const key = JSON.stringify([scope, gallery, pageSize]);
  const [cursor, setCursor] = useState({ key, page: 1 });
  // Reset in the same render as a range change: never request the old page with
  // a new page size, and never restore a previous filter's page on returning.
  if (cursor.key !== key) setCursor({ key, page: 1 });
  return {
    measureRef,
    ready,
    pageSize,
    page: cursor.key === key ? cursor.page : 1,
    setPage: (page: number) => setCursor({ key, page }),
  };
}
