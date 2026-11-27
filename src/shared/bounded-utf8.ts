import { consumeBoundedChunks } from './bounded-bytes';

/** Read only the allowed bytes and preserve UTF-8 characters split across chunks. */
export async function readBoundedUtf8(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  limitMessage = 'Response exceeds the scan limit',
): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    const size = await consumeBoundedChunks(reader, maxBytes, (chunk) => {
      text += decoder.decode(chunk, { stream: true });
    });
    if (size === null) throw Error(limitMessage);
    return text + decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
