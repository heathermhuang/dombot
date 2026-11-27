/** Read only the allowed bytes and preserve UTF-8 characters split across chunks. */
export async function readBoundedUtf8(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  limitMessage = 'Response exceeds the scan limit',
): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxBytes) throw Error(limitMessage);
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
