import { describe, expect, it } from 'vitest';
import { AfternicError } from './afternic/errors';
import { AtomError } from './atom/errors';
import { DynadotError, codeForStatus as dynadotCode } from './dynadot/errors';
import { SedoError } from './sedo/errors';
import {
  SpaceshipError,
  codeForStatus as spaceshipCode,
} from './spaceship/errors';

describe('market error status', () => {
  it.each([
    [0, true],
    [401, false],
    [499, false],
    [500, true],
    [599, true],
  ])('classifies a general failure with status %i', (status, retryable) => {
    const errors = [
      new AfternicError({
        code: 'FIXTURE',
        message: 'fixture',
        requestId: 'request',
        status,
      }),
      new AtomError('NETWORK', 'fixture', status),
      new DynadotError('NETWORK', 'fixture', status),
      new SedoError('FIXTURE', 'fixture', status),
      new SpaceshipError('NETWORK', 'fixture', status),
    ];
    expect(errors.map((error) => error.retryable)).toEqual(
      errors.map(() => retryable),
    );
  });

  it.each([
    [400, 'INVALID', 'INVALID'],
    [401, 'AUTH', 'AUTH'],
    [403, 'AUTH', 'SCOPE'],
    [404, 'NOT_FOUND', 'NOT_FOUND'],
    [409, 'CONFLICT', 'CONFLICT'],
    [422, 'HTTP_422', 'INVALID'],
    [429, 'RATE_LIMITED', 'RATE_LIMITED'],
    [502, 'HTTP_502', 'HTTP_502'],
  ])(
    'preserves the two REST provider mappings for %i',
    (status, dynadot, spaceship) => {
      expect(dynadotCode(status)).toBe(dynadot);
      expect(spaceshipCode(status)).toBe(spaceship);
    },
  );

  it('keeps rate-limit evidence separate from a generic 4xx refusal', () => {
    expect(
      new AfternicError({
        code: 'FIXTURE',
        message: 'fixture',
        requestId: 'request',
        status: 429,
      }).retryable,
    ).toBe(true);
    expect(new AtomError('RATE_LIMITED', 'fixture', 200).retryable).toBe(true);
    expect(new AtomError('DAILY_LIMIT', 'fixture', 429).retryable).toBe(false);
    expect(new DynadotError('RATE_LIMITED', 'fixture', 429).retryable).toBe(
      true,
    );
    expect(new SpaceshipError('RATE_LIMITED', 'fixture', 429).retryable).toBe(
      true,
    );
    expect(new SedoError('E11', 'fixture', 200).retryable).toBe(true);
    expect(new SedoError('E12', 'fixture', 429).retryable).toBe(false);
  });
});
