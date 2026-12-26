import { once } from 'node:events';

export const maxBytes = 2 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

// Keep at most one frame. After overflow discard through the next LF, not the
// next chunk: a suffix of an oversized message must never become a request.
export async function* frames(input, limit = maxBytes) {
  let parts = [], size = 0;
  function decode() {
    if (size > limit) return null;
    try { return utf8.decode(Buffer.concat(parts, size)).replace(/\r$/, ''); }
    catch { return null; }
  }
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0;
    while (start < bytes.length) {
      const lf = bytes.indexOf(10, start);
      const end = lf < 0 ? bytes.length : lf;
      size += end - start;
      if (size <= limit) parts.push(bytes.subarray(start, end));
      if (lf < 0) break;
      yield decode();
      parts = [];
      size = 0;
      start = lf + 1;
    }
  }
  if (size) yield decode();
}

export async function writeFrame(output, value) {
  const line = JSON.stringify(value);
  if (Buffer.byteLength(line) > maxBytes) throw new RangeError('Frame too large.');
  if (!output.write(line + '\n')) await once(output, 'drain');
}
