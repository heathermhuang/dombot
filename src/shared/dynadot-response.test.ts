import { expect, it } from 'vitest';
import {
  DYNADOT_MAX_RESPONSE_BYTES,
  readDynadotResponse,
} from './dynadot-response';

it('admits valid inventory up to the exact byte limit', () => {
  const json = '{"code":200,"data":{"domain_info_list":[]},"padding":"週"}';
  const encoder = new TextEncoder();
  const padding = ' '.repeat(
    DYNADOT_MAX_RESPONSE_BYTES - encoder.encode(json).byteLength,
  );
  expect(
    readDynadotResponse(200, encoder.encode(json + padding)).inventory,
  ).toBe('accepted');
  expect(
    readDynadotResponse(200, encoder.encode(json + padding + ' ')).inventory,
  ).toBe('invalid');
});
