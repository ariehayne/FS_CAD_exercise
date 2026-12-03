// Builds the saved file by splicing: the output is the original bytes with a
// few byte ranges replaced, removed or inserted. Everything outside those
// ranges is copied unchanged, so untouched data (unsupported entities, the
// header, comments, line endings, number formatting) stays byte-for-byte equal.

/** Replace original bytes [start, end) with `bytes`. start === end inserts. */
export interface Splice {
  start: number;
  end: number;
  bytes: Uint8Array;
}

/**
 * Applies splices to `original`. Splices must not overlap. Insertions at the
 * same offset keep the order they were given in, so the output is
 * deterministic for the same input.
 */
export function applySplices(original: Uint8Array, splices: readonly Splice[]): Uint8Array {
  const sorted = splices
    .map((s, order) => ({ ...s, order }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order);

  let size = original.length;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i]!;
    if (s.start < 0 || s.end < s.start || s.end > original.length) {
      throw new Error(`Splice out of range: [${s.start}, ${s.end}) in ${original.length} bytes`);
    }
    const prev = sorted[i - 1];
    if (prev && s.start < prev.end) {
      throw new Error(
        `Overlapping splices: [${prev.start}, ${prev.end}) and [${s.start}, ${s.end})`,
      );
    }
    size += s.bytes.length - (s.end - s.start);
  }

  const out = new Uint8Array(size);
  let from = 0; // next unread byte of the original
  let to = 0; // next free byte of the output
  for (const s of sorted) {
    out.set(original.subarray(from, s.start), to);
    to += s.start - from;
    out.set(s.bytes, to);
    to += s.bytes.length;
    from = s.end;
  }
  out.set(original.subarray(from), to);
  return out;
}
