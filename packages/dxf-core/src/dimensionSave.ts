// Writing edited and added dimensions, and added entities (LINE, CIRCLE,
// TEXT: their own record at the end of ENTITIES). A dimension is drawn from its
// anonymous block (*D1, ...), so besides its own values the block is written
// again from dimensionLayout(): lines, filled arrowheads (SOLID) and the text
// (MTEXT; TEXT in R12, which has no MTEXT). The rest of the file is copied
// as it is, like every other edit.
//
// New objects need handles: they are taken from $HANDSEED (the next free
// handle, which is then moved on). A file without $HANDSEED is an R12 file
// without handles, and gets none.

import { EditError } from "./commands";
import { dimensionLayout, dimStyleOf, type DimLayout } from "./dimensions";
import type { ParsedDxf } from "./document";
import { getCodec } from "./encoding";
import type { EntitySource } from "./entities";
import type { DimensionEntity, DxfEntity, Vec2 } from "./model";
import { formatNumber, splitMTextChunks } from "./save";
import type { Section } from "./structure";
import type { Token } from "./tokenizer";
import type { Splice } from "./writer";

type Pair = [code: number, value: string];

/** Group code lines as most files write them: the code right-aligned in three columns. */
function encodePairs(
  pairs: readonly Pair[],
  eol: string,
  codec: { encode(s: string): Uint8Array },
) {
  const parts = pairs.map(([code, value]) =>
    codec.encode(`${String(code).padStart(3)}${eol}${value}${eol}`),
  );
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const point = (code: number, p: Vec2): Pair[] => [
  [code, formatNumber(p.x)],
  [code + 10, formatNumber(p.y)],
  [code + 20, "0.0"],
];

/** A record (0 code to the next 0 code) inside [from, to). */
interface Rec {
  type: string;
  start: number;
  end: number;
}

function recordsIn(tokens: Token[], from: number, to: number): Rec[] {
  const out: Rec[] = [];
  for (let i = from; i < to; i++) {
    if (tokens[i]!.code !== 0) continue;
    const last = out.at(-1);
    if (last) last.end = i;
    out.push({ type: tokens[i]!.value.trim(), start: i, end: to });
  }
  return out;
}

/** First value of `code` in the record's own data, or undefined. */
function valueOf(tokens: Token[], rec: Rec, code: number): string | undefined {
  for (let i = rec.start + 1; i < rec.end; i++) {
    if (tokens[i]!.code === code) return tokens[i]!.value.trim();
    if (tokens[i]!.code >= 1000) break;
  }
  return undefined;
}

/** Everything the dimension writer needs to know about the file, found once. */
class DimensionWriter {
  private readonly tokens: Token[];
  private readonly codec;
  private readonly eol: string;
  readonly r12: boolean;
  /** Next free handle; null when the file has no handles. */
  private nextHandle: bigint | null;
  private readonly usedHandles: boolean;
  private readonly blocks: Rec[];
  private readonly blocksSection: Section | undefined;
  private nextBlock: number;
  readonly splices: Splice[] = [];
  /** New records to write before the BLOCKS section's ENDSEC, the ENTITIES', and the BLOCK_RECORD table's ENDTAB. */
  private readonly newBlocks: Pair[] = [];
  private readonly newEntities: Pair[] = [];
  private readonly newBlockRecords: Pair[] = [];
  private allocated = false;

  constructor(private readonly parsed: ParsedDxf) {
    const s = parsed.structure;
    this.tokens = s.tokens;
    this.codec = getCodec(s.writeEncoding);
    this.eol = s.eol;
    const version = s.header.get("$ACADVER")?.[0]?.value.trim() ?? "";
    this.r12 = version === "" || version <= "AC1009";
    const seed = s.header.get("$HANDSEED")?.[0]?.value.trim();
    this.usedHandles = seed !== undefined;
    this.nextHandle = seed === undefined ? null : this.freeHandle(seed);
    this.blocksSection = s.sections.find((x) => x.name === "BLOCKS");
    this.blocks = this.blocksSection
      ? recordsIn(this.tokens, this.blocksSection.start + 2, this.blocksSection.end).filter(
          (r) => r.type === "BLOCK",
        )
      : [];
    // *D<n> names in use, in blocks and block records.
    let max = 0;
    const names = [
      ...this.blocks.map((b) => valueOf(this.tokens, b, 2)),
      ...(s.tables.get("BLOCK_RECORD") ?? []).map((r) => valueOf(this.tokens, r, 2)),
    ];
    for (const name of names) {
      const m = /^\*D(\d+)$/i.exec(name ?? "");
      if (m) max = Math.max(max, Number(m[1]));
    }
    this.nextBlock = max + 1;
  }

  /** $HANDSEED, or one past the largest handle in the file if that is larger (a bad seed). */
  private freeHandle(seed: string): bigint {
    let next = /^[0-9a-f]+$/i.test(seed) ? BigInt("0x" + seed) : 1n;
    for (const t of this.tokens) {
      if (t.code !== 5 && t.code !== 105) continue;
      const v = t.value.trim();
      if (!/^[0-9a-f]{1,16}$/i.test(v)) continue;
      const h = BigInt("0x" + v) + 1n;
      if (h > next) next = h;
    }
    return next;
  }

  private handle(): string | null {
    if (this.nextHandle === null) return null;
    const h = this.nextHandle.toString(16).toUpperCase();
    this.nextHandle++;
    this.allocated = true;
    return h;
  }

  private handlePairs(owner: string | undefined): Pair[] {
    const h = this.handle();
    const out: Pair[] = h === null ? [] : [[5, h]];
    if (!this.r12 && owner) out.push([330, owner]);
    return out;
  }

  private textStyle(d: DimensionEntity): string {
    const style = dimStyleOf(this.parsed.document, d);
    const styles = this.parsed.document.styles.map((s) => s.name);
    return (
      style.textStyle ??
      styles.find((s) => s.toLowerCase() === "standard") ??
      styles[0] ??
      "STANDARD"
    );
  }

  /** The block's entities for the dimension's layout. */
  private blockContent(d: DimensionEntity, layout: DimLayout, owner: string | undefined): Pair[] {
    const style = dimStyleOf(this.parsed.document, d);
    const out: Pair[] = [];
    const head = (type: string, subclass: string, color: number): Pair[] => [
      [0, type],
      ...this.handlePairs(owner),
      ...(this.r12 ? [] : ([[100, "AcDbEntity"]] as Pair[])),
      [8, "0"],
      [62, String(color)],
      ...(this.r12 ? [] : ([[100, subclass]] as Pair[])),
    ];
    for (const [lines, color] of [
      [layout.extensions, style.clre],
      [layout.lines, style.clrd],
    ] as const) {
      for (const [a, b] of lines) {
        out.push(...head("LINE", "AcDbLine", color), ...point(10, a), ...point(11, b));
      }
    }
    for (const [tip, b, c] of layout.arrows) {
      // SOLID corners go 1-2-4-3 around; a triangle repeats its last corner.
      out.push(
        ...head("SOLID", "AcDbTrace", style.clrd),
        ...point(10, tip),
        ...point(11, b),
        ...point(12, c),
        ...point(13, c),
      );
    }
    const t = layout.text;
    if (t) {
      const textStyle = this.textStyle(d);
      if (this.r12) {
        out.push(
          ...head("TEXT", "AcDbText", style.clrt),
          ...point(10, t.at),
          [40, formatNumber(t.height)],
          [1, t.content],
          [50, formatNumber(t.rotation)],
          [7, textStyle],
          [72, "1"],
          ...point(11, t.at),
          [73, "2"],
        );
      } else {
        const rad = (t.rotation * Math.PI) / 180;
        const chunks = splitMTextChunks(t.content);
        out.push(
          ...head("MTEXT", "AcDbMText", style.clrt),
          ...point(10, t.at),
          [40, formatNumber(t.height)],
          // 5: attached at its middle.
          [71, "5"],
          [72, "1"],
          ...chunks.slice(0, -1).map((c): Pair => [3, c]),
          [1, chunks.at(-1)!],
          [7, textStyle],
          // The direction as a vector: code 50's unit is ambiguous between readers.
          ...point(11, { x: Math.cos(rad), y: Math.sin(rad) }),
        );
      }
    }
    return out;
  }

  private layoutOf(d: DimensionEntity): DimLayout {
    const layout = dimensionLayout(d, dimStyleOf(this.parsed.document, d));
    if (!layout) throw new EditError(`DIMENSION ${d.handle}: it cannot be laid out to be saved`);
    return layout;
  }

  /** Rewrites an edited dimension's values and its block. */
  edited(src: EntitySource, before: DimensionEntity, after: DimensionEntity): void {
    this.values(src, before, after);
    if (!after.block) return; // drawn from its values by readers
    const block = this.blocks.find(
      (b) => valueOf(this.tokens, b, 2)?.toLowerCase() === after.block!.toLowerCase(),
    );
    if (!block) return;
    const users = this.parsed.document.entities.filter(
      (e) => e.type === "DIMENSION" && e.block?.toLowerCase() === after.block!.toLowerCase(),
    );
    if (users.length > 1) {
      throw new EditError(
        `DIMENSION ${after.handle}: its block ${after.block} is shared with another dimension, so it cannot be redrawn`,
      );
    }
    const end = recordsIn(this.tokens, block.end, this.blocksSection!.end).find(
      (r) => r.type === "ENDBLK",
    );
    if (!end) throw new EditError(`Block ${after.block} has no ENDBLK`);
    const owner = valueOf(this.tokens, block, 330);
    this.splices.push({
      start: this.tokens[block.end]!.start,
      end: this.tokens[end.start]!.start,
      bytes: encodePairs(
        this.blockContent(after, this.layoutOf(after), owner),
        this.eol,
        this.codec,
      ),
    });
  }

  private values(src: EntitySource, before: DimensionEntity, after: DimensionEntity): void {
    const t = this.tokens;
    const replace = (code: number, value: string) => {
      const i = src.codes.get(code);
      if (i === undefined) return false;
      this.splices.push({
        start: t[i]!.valueStart,
        end: t[i]!.valueEnd,
        bytes: this.codec.encode(value),
      });
      return true;
    };
    /** Inserts pairs after the token at index i (after its z, for a point's y). */
    const insertAfter = (i: number, pairs: Pair[]) => {
      const at = t[i + 1]?.code === t[i]!.code + 10 ? i + 1 : i;
      this.splices.push({
        start: t[at]!.end,
        end: t[at]!.end,
        bytes: encodePairs(pairs, this.eol, this.codec),
      });
    };
    const anchor = src.codes.get(20) ?? src.codes.get(10)!;

    const points = [
      ["defPoint", 10],
      ["textMidpoint", 11],
      ["defPoint2", 13],
      ["defPoint3", 14],
      ["defPoint4", 15],
    ] as const;
    for (const [key, code] of points) {
      const p0 = before[key];
      const p1 = after[key];
      if (!p1 || (p0 && p0.x === p1.x && p0.y === p1.y)) continue;
      if (src.codes.has(code)) {
        replace(code, formatNumber(p1.x));
        replace(code + 10, formatNumber(p1.y));
      } else if (code === 11) {
        insertAfter(anchor, point(11, p1));
      } else {
        throw new EditError(`DIMENSION ${after.handle}: the file stores no group code ${code}`);
      }
    }
    if (after.flags !== before.flags && !replace(70, String(after.flags))) {
      insertAfter(anchor, [[70, String(after.flags)]]);
    }
    if (after.text !== before.text && after.text !== undefined && !replace(1, after.text)) {
      insertAfter(src.codes.get(70) ?? anchor, [[1, after.text]]);
    }
    if (after.measurement !== undefined && after.measurement !== before.measurement) {
      replace(42, formatNumber(after.measurement));
    }
  }

  /** A dimension the file does not have yet: the entity, its block and block record. */
  added(d: DimensionEntity): void {
    const t = this.tokens;
    const layout = this.layoutOf(d);
    const name = `*D${this.nextBlock++}`;
    const tables = this.parsed.structure.sections.find((s) => s.name === "TABLES");
    // From R2000 on, every block has a BLOCK_RECORD, which owns its entities.
    let record: string | undefined;
    let modelSpace: string | undefined;
    if (!this.r12 && tables) {
      const recs = recordsIn(t, tables.start + 2, tables.end);
      const table = recs.findIndex(
        (r) => r.type === "TABLE" && valueOf(t, r, 2)?.toUpperCase() === "BLOCK_RECORD",
      );
      const endtab = recs.findIndex((r, i) => i > table && r.type === "ENDTAB");
      if (table >= 0 && endtab >= 0) {
        modelSpace = this.modelSpace();
        const h = this.handle();
        record = h ?? undefined;
        this.newBlockRecords.push(
          [0, "BLOCK_RECORD"],
          ...(h === null ? [] : ([[5, h]] as Pair[])),
          ...((valueOf(t, recs[table]!, 5) ? [[330, valueOf(t, recs[table]!, 5)!]] : []) as Pair[]),
          [100, "AcDbSymbolTableRecord"],
          [100, "AcDbBlockTableRecord"],
          [2, name],
          [70, "0"],
          [280, "1"],
          [281, "0"],
        );
        this.blockRecordAt ??= recs[endtab]!.start;
      }
    }
    const sub = (s: string): Pair[] => (this.r12 ? [] : [[100, s]]);
    // Into the BLOCKS section, or one made for it (see finish).
    this.newBlocks.push(
      [0, "BLOCK"],
      ...this.handlePairs(record),
      ...sub("AcDbEntity"),
      [8, "0"],
      ...sub("AcDbBlockBegin"),
      [2, name],
      [70, "1"],
      ...point(10, { x: 0, y: 0 }),
      [3, name],
      [1, ""],
      ...this.blockContent(d, layout, record),
      [0, "ENDBLK"],
      ...this.handlePairs(record),
      ...sub("AcDbEntity"),
      [8, "0"],
      ...sub("AcDbBlockEnd"),
    );
    const entity: Pair[] = [
      [0, "DIMENSION"],
      ...this.handlePairs(modelSpace),
      ...sub("AcDbEntity"),
      [8, d.layer],
      ...sub("AcDbDimension"),
      [2, name],
      ...point(10, d.defPoint),
      ...point(11, d.textMidpoint ?? d.defPoint),
      [70, String(d.flags)],
      // The text's attachment point: middle center (R2000 on).
      ...((this.r12 ? [] : [[71, "5"]]) as Pair[]),
      ...((d.text !== undefined ? [[1, d.text]] : []) as Pair[]),
      [3, d.style],
    ];
    if (d.dimType === 0 || d.dimType === 1) {
      entity.push(
        ...sub("AcDbAlignedDimension"),
        ...point(13, d.defPoint2!),
        ...point(14, d.defPoint3!),
      );
      if (d.dimType === 0) {
        entity.push([50, formatNumber(d.angle ?? 0)], ...sub("AcDbRotatedDimension"));
      }
    } else {
      entity.push(
        ...sub(d.dimType === 3 ? "AcDbDiametricDimension" : "AcDbRadialDimension"),
        ...point(15, d.defPoint4!),
        [40, "0.0"],
      );
    }
    this.newEntities.push(...entity);
  }

  private blockRecordAt: number | undefined;

  /** The handle of *Model_Space's block record, which owns model-space entities (R2000 on). */
  private modelSpace(): string | undefined {
    if (this.r12) return undefined;
    const t = this.tokens;
    return (this.parsed.structure.tables.get("BLOCK_RECORD") ?? [])
      .map((r) => [valueOf(t, r, 2), valueOf(t, r, 5)] as const)
      .find(([n]) => n?.toUpperCase() === "*MODEL_SPACE")?.[1];
  }

  /** A LINE, CIRCLE or TEXT the file does not have yet. */
  addedEntity(e: DxfEntity): void {
    const sub = (s: string): Pair[] => (this.r12 ? [] : [[100, s]]);
    const head = (subclass: string): Pair[] => [
      [0, e.type],
      ...this.handlePairs(this.modelSpace()),
      ...sub("AcDbEntity"),
      [8, e.layer],
      ...sub(subclass),
    ];
    switch (e.type) {
      case "LINE":
        this.newEntities.push(...head("AcDbLine"), ...point(10, e.start), ...point(11, e.end));
        return;
      case "CIRCLE":
        this.newEntities.push(...head("AcDbCircle"), ...point(10, e.center), [
          40,
          formatNumber(e.radius),
        ]);
        return;
      case "TEXT":
        this.newEntities.push(
          ...head("AcDbText"),
          ...point(10, e.insert),
          [40, formatNumber(e.height)],
          [1, e.text],
          ...((e.rotation !== 0 ? [[50, formatNumber(e.rotation)]] : []) as Pair[]),
          [7, e.style],
          // The second subclass holds the alignment, which is the default (left, baseline).
          ...sub("AcDbText"),
        );
        return;
      default:
        throw new EditError(`${e.type} ${e.handle}: this kind of entity cannot be added`);
    }
  }

  /** All splices: edits, new records, and $HANDSEED moved on. */
  finish(): Splice[] {
    const s = this.parsed.structure;
    const t = this.tokens;
    const insertBefore = (index: number, pairs: Pair[]) => {
      if (pairs.length === 0) return;
      const at = t[index]!.start;
      this.splices.push({ start: at, end: at, bytes: encodePairs(pairs, this.eol, this.codec) });
    };
    if (this.blockRecordAt !== undefined) insertBefore(this.blockRecordAt, this.newBlockRecords);
    const entities = s.sections.find((x) => x.name === "ENTITIES");
    if (this.blocksSection && this.blocksSection.end < t.length) {
      insertBefore(this.blocksSection.end, this.newBlocks);
    } else if (!this.blocksSection && entities && this.newBlocks.length > 0) {
      // A file without blocks (allowed in R12): a BLOCKS section before ENTITIES.
      insertBefore(entities.start, [
        [0, "SECTION"],
        [2, "BLOCKS"],
        ...this.newBlocks,
        [0, "ENDSEC"],
      ]);
    }
    if (this.newEntities.length > 0) {
      if (!entities || entities.end >= t.length)
        throw new EditError("The file has no complete ENTITIES section to add to");
      insertBefore(entities.end, this.newEntities);
    }
    if (this.allocated && this.usedHandles) {
      const seed = s.header.get("$HANDSEED")![0]!;
      this.splices.push({
        start: seed.valueStart,
        end: seed.valueEnd,
        bytes: this.codec.encode(this.nextHandle!.toString(16).toUpperCase()),
      });
    }
    return this.splices;
  }
}

export { DimensionWriter };
