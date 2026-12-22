import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { it, expect } from 'vitest';
import { checkScannerConfig } from './scanner-config.mjs';

it.each(['agent-readiness', 'gateway'])(
  'requires public fetch on the %s page probe',
  (name) => {
    const file = 'hosted/wrangler.' + name + '.jsonc';
    const { config, error } = ts.parseConfigFileTextToJson(
      file,
      readFileSync(file, 'utf8'),
    );
    expect(error).toBeUndefined();
    expect(() => checkScannerConfig(config)).not.toThrow();
    expect(() =>
      checkScannerConfig({
        ...config,
        compatibility_flags: config.compatibility_flags.filter(
          (x) => x !== 'global_fetch_strictly_public',
        ),
      }),
    ).toThrow(/public/);
    expect(() =>
      checkScannerConfig({
        ...config,
        compatibility_flags: [
          ...config.compatibility_flags,
          'global_fetch_private_origin',
        ],
      }),
    ).toThrow(/public/);
  },
);
