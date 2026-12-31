// A mask is a retain instruction only for the same existing field. Never
// persist an edited mask or send it to a provider. Empty fields clear.
const prefix = '••••';
const mask = (s: string) => prefix + (s.length >= 10 ? s.slice(-4) : '');
type Values = Record<string, string | undefined>;
export function credentialView(values: Values) {
  return Object.fromEntries(
    Object.entries(values).flatMap(([k, v]) => (v ? [[k, mask(v)]] : [])),
  ) as Record<string, string>;
}
export function credentialEdits(
  input: Record<string, string>,
  saved: Values,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).flatMap(([k, value]) => {
      const v = value.trim();
      if (!v) return [];
      if (!v.includes(prefix)) return [[k, v]];
      const prior = Object.hasOwn(saved, k) && saved[k];
      if (!prior || v !== mask(prior))
        throw new Error(
          'Saved credentials changed. Reopen settings and replace the whole field.',
        );
      return [[k, prior]];
    }),
  );
}
