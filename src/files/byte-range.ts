import type { ByteRange } from '../storage/storage-driver.interface.js';

/**
 * 028: parses an HTTP `Range` header for a file of `size` bytes (RFC 9110 §14.1.2), single range
 * only — what browsers send to play and seek a `<video>`:
 * - `undefined`: no usable header (absent, not `bytes=`, or several ranges) → send the whole file (200);
 * - `'unsatisfiable'`: a well-formed range outside the file → 416 with `Content-Range: bytes *\/size`;
 * - otherwise the inclusive, clamped range → 206.
 */
export function parseByteRange(header: string | string[] | undefined, size: number): ByteRange | 'unsatisfiable' | undefined {
  if (typeof header !== 'string') return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return undefined; // malformed or multi-range: ignore it, as RFC 9110 allows
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return undefined;
  if (size <= 0) return 'unsatisfiable';

  if (rawStart === '') {
    // Suffix range: the last N bytes.
    const suffix = Number(rawEnd);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  const end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1);
  if (start >= size || end < start) return 'unsatisfiable';
  return { start, end };
}
