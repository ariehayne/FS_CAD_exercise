// Saving: original bytes + edit commands -> new file bytes.
// Only values that actually changed are rewritten; deleted entities are cut
// out; every other byte is copied from the original.

import { applyCommands, EditError, type EditCommand } from "./commands";
import { DimensionWriter } from "./dimensionSave";
import { parseDxf, type ParsedDxf } from "./document";
import { getCodec } from "./encoding";
import type { EntitySource } from "./entities";
import type { DimensionEntity, DxfEntity, Vec2 } from "./model";
import { latin1 } from "./tokenizer";
import { applySplices, type Splice } from "./writer";

/** Which group codes hold each editable property. Points use [x code, y code]. */
const CODES: Record<string, Record<string, number | [number, number]>> = {
  LINE: { layer: 8, start: [10, 20], end: [11, 21] },
  CIRCLE: { layer: 8, center: [10, 20], radius: 40 },
  ARC: { layer: 8, center: [10, 20], radius: 40, startAngle: 50, endAngle: 51 },
  TEXT: { layer: 8, insert: [10, 20], alignPoint: [11, 21], height: 40, text: 1 },
  MTEXT: { layer: 8, insert: [10, 20], height: 40 }, // text: see mtextSplice
  DIMENSION: { layer: 8 },
};

/** MTEXT stores long text as 250-character chunks: code 3 for all but the last, code 1 last. */
const MTEXT_CHUNK = 250;

/**
 * DXF number text. Uses JavaScript's shortest exact form, so it reads back as
 * the same double, and always has a decimal point: "50.0", "0.25". Very large
 * or small values keep the exponent with the point in the mantissa: "1.0E+21",
 * "1.5E-10" (DXF readers accept that; "1e+21.0" would be rejected).
 */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Cannot write ${n} to DXF`);
  if (Object.is(n, -0)) n = 0;
  const [mantissa, exponent] = String(n).split("e");
  const m = mantissa!.includes(".") ? mantissa! : mantissa + ".0";
  // String() already writes the sign: "1e+21", "1e-7".
  return exponent === undefined ? m : `${m}E${exponent}`;
}

export function saveDxf(original: Uint8Array, commands: readonly EditCommand[]): Uint8Array {
  if (commands.length === 0) return applySplices(original, []);
  const parsed = parseDxf(original);
  const edits = applyCommands(parsed.document.entities, commands, parsed.document);
  const before = new Map(parsed.document.entities.map((e) => [e.handle, e]));
  const dimensions = new DimensionWriter(parsed);

  const splices: Splice[] = [];
  // Handles in file order, so splice order (and output) never depends on command order.
  for (const [handle, src] of parsed.sources) {
    if (!edits.has(handle)) continue;
    const after = edits.get(handle)!;
    const was = before.get(handle)!;
    if (after === null) {
      splices.push(deleteSplice(parsed, src));
      continue;
    }
    splices.push(...valueSplices(parsed, src, was, after));
    if (after.type === "DIMENSION" && redrawn(was as DimensionEntity, after)) {
      dimensions.edited(src, was as DimensionEntity, after);
    }
  }
  // Added dimensions and entities, in the order they were added; deleted again ones are gone.
  for (const [handle, after] of edits) {
    if (before.has(handle) || !after) continue;
    if (after.type === "DIMENSION") dimensions.added(after);
    else dimensions.addedEntity(after);
  }
  splices.push(...dimensions.finish());
  return applySplices(original, splices);
}

/** Whether a dimension changed more than its layer, so its block must be drawn again. */
function redrawn(before: DimensionEntity, after: DimensionEntity): boolean {
  return JSON.stringify({ ...before, layer: "" }) !== JSON.stringify({ ...after, layer: "" });
}

function deleteSplice(parsed: ParsedDxf, src: EntitySource): Splice {
  const { tokens } = parsed.structure;
  let last = src.record.end - 1;
  // A 999 comment just before the next entity is not part of this one; keep it.
  while (last > src.record.start && tokens[last]!.code === 999) last--;
  return {
    start: tokens[src.record.start]!.start,
    end: tokens[last]!.end,
    bytes: new Uint8Array(),
  };
}

function valueSplices(
  parsed: ParsedDxf,
  src: EntitySource,
  before: DxfEntity,
  after: DxfEntity,
): Splice[] {
  const { tokens } = parsed.structure;
  const codec = getCodec(parsed.structure.writeEncoding);
  const splices: Splice[] = [];
  const b = before as unknown as Record<string, unknown>;
  const a = after as unknown as Record<string, unknown>;

  const replace = (code: number, text: string, prop: string) => {
    const i = src.codes.get(code);
    if (i === undefined) {
      throw new EditError(
        `${after.type} ${after.handle}: ${prop} is not stored in the file (no group code ${code})`,
      );
    }
    splices.push({
      start: tokens[i]!.valueStart,
      end: tokens[i]!.valueEnd,
      bytes: codec.encode(text),
    });
  };

  for (const [prop, codes] of Object.entries(CODES[after.type] ?? {})) {
    if (Array.isArray(codes)) {
      const p0 = b[prop] as Vec2 | undefined;
      const p1 = a[prop] as Vec2 | undefined;
      if (!p1) continue;
      if (p0?.x !== p1.x) replace(codes[0], formatNumber(p1.x), prop);
      if (p0?.y !== p1.y) replace(codes[1], formatNumber(p1.y), prop);
    } else if (b[prop] !== a[prop]) {
      const v = a[prop];
      replace(codes, typeof v === "number" ? formatNumber(v) : String(v), prop);
    }
  }
  if (after.type === "MTEXT" && before.type === "MTEXT" && after.text !== before.text) {
    splices.push(mtextSplice(parsed, src, after.text));
  }
  return splices;
}

/**
 * Splits MTEXT content into chunks of at most 250 characters (code points, so
 * no surrogate pair is split). A chunk never ends on "^", so caret pairs such
 * as "^J" stay together, like ezdxf does.
 */
export function splitMTextChunks(text: string): string[] {
  const chars = Array.from(text);
  const chunks: string[] = [];
  for (let i = 0; i < chars.length;) {
    let n = Math.min(MTEXT_CHUNK, chars.length - i);
    if (i + n < chars.length && chars[i + n - 1] === "^") n--;
    chunks.push(chars.slice(i, i + n).join(""));
    i += n;
  }
  return chunks.length > 0 ? chunks : [""];
}

/** Replaces all of MTEXT's 3/1 text chunks with new ones, keeping the file's code formatting. */
function mtextSplice(parsed: ParsedDxf, src: EntitySource, text: string): Splice {
  const { tokens, bytes } = parsed.structure;
  const codec = getCodec(parsed.structure.writeEncoding);
  const last = src.codes.get(1);
  if (last === undefined)
    throw new EditError(`MTEXT ${src.record.handle}: the file stores no text (code 1)`);
  // The splice replaces [first chunk, code 1]. That is only safe when the 3s
  // sit directly before the 1 with nothing in between; otherwise codes in
  // between (style, height, ...) would be lost, so refuse instead.
  const first = src.chunks[0] ?? last;
  const contiguous = src.chunks.every((i, k) => i === last - src.chunks.length + k);
  if (!contiguous) {
    throw new EditError(
      `MTEXT ${src.record.handle}: its text chunks are not stored together; editing its text is not supported`,
    );
  }

  const t = tokens[last]!;
  // Reuse the file's own code-line format (padding, line ending) for the new lines.
  const codeLine = latin1(bytes, t.start, t.valueStart);
  const eol = codeLine.endsWith("\r\n") ? "\r\n" : "\n";
  const code1 = codeLine.slice(0, -eol.length);
  const code3 = code1.replace("1", "3");

  const chunks = splitMTextChunks(text);

  const parts: Uint8Array[] = [];
  const ascii = (s: string) => new TextEncoder().encode(s);
  chunks.forEach((chunk, i) => {
    parts.push(
      ascii((i === chunks.length - 1 ? code1 : code3) + eol),
      codec.encode(chunk),
      ascii(eol),
    );
  });
  // The last chunk's line ending is the original one after the 1 value, which stays in place.
  parts.pop();
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { start: tokens[first]!.start, end: t.valueEnd, bytes: out };
}
