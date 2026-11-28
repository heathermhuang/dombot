/** Give the caller only in-budget chunks. The caller owns the reader lifecycle. */
export async function consumeBoundedChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
  consume: (chunk: Uint8Array) => void,
): Promise<number | null> {
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return size;
    size += value.byteLength;
    if (size > maxBytes) return null;
    consume(value);
  }
}

export async function collectBoundedBytes(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
) {
  const chunks: Uint8Array[] = [];
  const size = await consumeBoundedChunks(reader, maxBytes, (chunk) =>
    chunks.push(chunk),
  );
  if (size === null) return null;
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
