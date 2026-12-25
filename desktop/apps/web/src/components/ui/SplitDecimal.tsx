import type { ReactNode } from 'react';

/**
 * Splits a decimal number string into integer + muted decimal spans while keeping
 * the outer element's normalized textContent identical to the original string
 * (e.g. "42.125", "4.2125 元", "+10.125 积分").
 */
export function SplitDecimal({
  value,
  prefix = '',
  suffix = '',
  groupThousands = false,
  className = '',
}: {
  value: string | number | null | undefined;
  prefix?: string;
  suffix?: string;
  groupThousands?: boolean;
  className?: string;
}): ReactNode {
  if (value === undefined || value === null || value === '' || value === '—') {
    return <span className={className}>—</span>;
  }
  const raw = typeof value === 'number' ? String(value) : value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    return (
      <span className={className}>
        {prefix}
        {raw}
        {suffix}
      </span>
    );
  }
  const [, sign, whole, frac] = match;
  const formattedWhole =
    groupThousands && whole.length > 3 ? Number(whole).toLocaleString('en-US') : whole;
  return (
    <span className={`vb-split-num${className ? ` ${className}` : ''}`}>
      {prefix && <span className="vb-num-prefix">{prefix}</span>}
      <span className="vb-num-int">
        {sign}
        {formattedWhole}
      </span>
      {frac !== undefined && <span className="vb-num-dec">.{frac}</span>}
      {suffix && <span className="vb-num-unit">{suffix}</span>}
    </span>
  );
}

export function SparklineAreaSvg({
  path = 'M0 18 Q 16 16 28 11 T 64 4',
  color = '#2f54eb',
  className = '',
}: {
  path?: string;
  color?: string;
  className?: string;
}) {
  return (
    <svg
      width="64"
      height="24"
      viewBox="0 0 64 24"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 overflow-visible${className ? ` ${className}` : ''}`}
    >
      <path d={`${path} L 64 24 L 0 24 Z`} fill={color} opacity="0.13" />
      <path
        d={path}
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
