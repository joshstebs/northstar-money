export const maxWebhookBytes = 64 * 1024;

// Enforce the limit while reading, including chunked requests with no declared
// length. Buffering request.text() first would enforce the cap too late.
export async function readWebhookBody(request: Request): Promise<string> {
  if (Number(request.headers.get('content-length')) > maxWebhookBytes) {
    throw new RangeError('Webhook body too large');
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxWebhookBytes) {
        await reader.cancel().catch(() => {});
        throw new RangeError('Webhook body too large');
      }
      chunks.push(value);
    }
    return new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks));
  } finally { reader.releaseLock(); }
}
