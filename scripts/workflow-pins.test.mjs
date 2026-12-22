import { readdirSync, readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
it('pins external actions and reusable workflows to full commit IDs', () => {
  const dir = '.github/workflows/';
  const floating = [];
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    const source = readFileSync(dir + file, 'utf8');
    for (const [, ref] of source.matchAll(
      /^\s*(?:-\s*)?uses:\s*['"]?([^'"\s#]+)/gm,
    )) {
      if (!ref.startsWith('./') && !/@[0-9a-f]{40}$/.test(ref))
        floating.push({ file, ref });
    }
  }
  expect(floating).toEqual([]);
});
