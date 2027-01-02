// Display names and optional machine labels share one UI/API rule. Reject invisible-only
// labels, bidirectional overrides and zero-width separators, but not emoji joiners.
export function validStationName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 160 &&
    Array.from(value).length <= 80 &&
    !/[\p{Cc}\p{Cs}\u2028\u2029\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u.test(
      value,
    ) &&
    /[^\p{Cf}\s]/u.test(value)
  );
}
