import { expect, it, vi } from 'vitest';
import { readBoundedUtf8 } from './bounded-utf8';

it('decodes an exact-byte stream with a split multibyte code point and releases it', async () => {
  const bytes = new TextEncoder().encode('A界');
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 2));
      controller.enqueue(bytes.subarray(2));
      controller.close();
    },
  });
  await expect(readBoundedUtf8(body, bytes.length)).resolves.toBe('A界');
  expect(body.locked).toBe(false);
  await expect(readBoundedUtf8(null, 0)).resolves.toBe('');
});

it('cancels an overflowing byte stream and reports the size violation even if cancellation rejects', async () => {
  const cancel = vi.fn(async () => {
    throw Error('fixture cancel failure');
  });
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1]));
      controller.enqueue(new Uint8Array([2, 3]));
    },
    cancel,
  });
  await expect(readBoundedUtf8(body, 2)).rejects.toThrow(
    'Response exceeds the scan limit',
  );
  expect(cancel).toHaveBeenCalledOnce();
  expect(body.locked).toBe(false);
});
