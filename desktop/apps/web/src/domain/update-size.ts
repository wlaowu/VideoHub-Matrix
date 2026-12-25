export function bytes(value: number) {
  const unit = value < 1024 ? 0 : value < 1024 ** 2 ? 1 : 2;
  const amount = (value / 1024 ** unit).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  return `${amount} ${['B', 'KiB', 'MiB'][unit]}`;
}
