const SCALE = 1_000_000n;
export function rateUnits(rate: string): bigint {
  if (!/^\d{1,7}(?:\.\d{1,4})?$/.test(rate)) throw new Error('RATE_INVALID');
  const result = units(rate);
  if (result <= 0n || result > 1_000_000n * SCALE) throw new Error('RATE_INVALID');
  return result;
}
function units(value: string): bigint {
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(6, '0'));
}
export function decimal(value: bigint, places: number): string {
  const magnitude = (value < 0n ? -value : value).toString().padStart(places + 1, '0');
  const fraction = magnitude.slice(-places).replace(/0+$/, '');
  return (value < 0n ? '-' : '') + magnitude.slice(0, -places) + (fraction ? '.' + fraction : '');
}
export function orderAmount(points: string, rate: string): string {
  if (!/^\d{1,11}(?:\.\d{1,4})?$/.test(points)) throw new Error('POINTS_INVALID');
  const p = units(points) * SCALE,
    r = rateUnits(rate);
  if (p === 0n || p % r !== 0n || p / r >= 1_000_000_000_000n * SCALE)
    throw new Error('AMOUNT_INVALID');
  return decimal(p / r, 6);
}
