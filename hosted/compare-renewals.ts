// Compare owner-confirmed offers only. No portfolio identifiers or prices
// leave the page. All input amounts cover the same period, including taxes.
export function compareCosts(
  current: string,
  alternative: string,
  fees: string,
  places: number,
) {
  if (![0, 1, 2, 3].includes(places)) return null;
  const minor = (raw: string) => {
    const parts = /^(\d{1,12})(?:\.(\d{1,3}))?$/.exec(raw.trim());
    if (!parts || (parts[2]?.length ?? 0) > places) return null;
    return BigInt(parts[1] + (parts[2] ?? '').padEnd(places, '0'));
  };
  const a = minor(current),
    b = minor(alternative),
    c = minor(fees);
  if (!a || !b || c === null) return null;
  const delta = a - b - c,
    abs = delta < 0n ? -delta : delta;
  const digits = abs.toString().padStart(places + 1, '0');
  return {
    direction: delta === 0n ? 'equal' : delta > 0n ? 'less' : 'more',
    amount: places
      ? digits.slice(0, -places) + '.' + digits.slice(-places)
      : digits,
  };
}
