export interface ReadResponseOptions {
  /** Content length used when the response omits the header. */
  total?: number;
  onProgress?: (fraction: number) => void;
}

/** Reads a response body and reports download progress when the size is known. */
export async function readResponseBytes(
  response: Response,
  { total: fallbackTotal = 0, onProgress }: ReadResponseOptions = {},
): Promise<Uint8Array> {
  const total = Number(response.headers.get("content-length")) || fallbackTotal;
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    onProgress?.(1);

    return bytes;
  }

  const chunks: Uint8Array[] = [];
  let received = 0;

  for (;;) {
    // oxlint-disable-next-line no-await-in-loop
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    chunks.push(value);
    received += value.byteLength;
    if (total > 0) onProgress?.(Math.min(1, received / total));
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress?.(1);

  return bytes;
}
