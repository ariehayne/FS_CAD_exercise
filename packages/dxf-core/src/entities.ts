// Parses the supported entity types and the LAYER/STYLE tables from the file
// structure. Each parsed entity also returns where its values came from
// (group code -> token index), which the writer uses to change them in place.

import type {
  DimensionEntity,
  DxfEntity,
  Layer,
  MTextEntity,
  TextEntity,
  TextStyle,
  Vec2,
} from "./model";
import {
  DIMSTYLE_CODES,
  DIMSTYLE_DEFAULTS,
  DIMSTYLE_HEADER,
  setStyleValue,
  type DimStyle,
} from "./dimensions";
import { scanEntity, type DxfStructure, type EntityRecord, type RecordSpan } from "./structure";
import type { DxfWarning, Token } from "./tokenizer";

export interface EntitySource {
  record: EntityRecord;
  /** First occurrence of each group code in the entity's own data -> token index. */
  codes: Map<number, number>;
  /** All code-3 tokens in order (MTEXT text chunks; DIMENSION style is the first). */
  chunks: number[];
}

class InvalidEntity extends Error {}

/** Reads typed values for one entity; throws InvalidEntity for a missing or broken required value. */
class EntityReader {
  constructor(
    private tokens: Token[],
    private codes: Map<number, number>,
    private warnings: DxfWarning[],
    private where: { line: number; handle: string; type: string },
  ) {}

  has(code: number): boolean {
    return this.codes.has(code);
  }

  str(code: number, fallback?: string): string {
    const i = this.codes.get(code);
    if (i === undefined) {
      if (fallback === undefined) throw new InvalidEntity(`missing group code ${code}`);
      return fallback;
    }
    return this.tokens[i]!.value;
  }

  num(code: number, fallback?: number): number {
    const i = this.codes.get(code);
    if (i === undefined) {
      if (fallback === undefined) throw new InvalidEntity(`missing group code ${code}`);
      return fallback;
    }
    const raw = this.tokens[i]!.value.trim();
    const n = Number(raw);
    if (raw === "" || !Number.isFinite(n)) {
      throw new InvalidEntity(
        `group code ${code} (line ${this.tokens[i]!.line + 1}) is not a number: "${raw.slice(0, 30)}"`,
      );
    }
    return n;
  }

  /** Point from codes (c, c+10). */
  point(code: number): Vec2 {
    return { x: this.num(code), y: this.num(code + 10) };
  }

  optPoint(code: number): Vec2 | undefined {
    return this.has(code) && this.has(code + 10) ? this.point(code) : undefined;
  }

  warn(message: string) {
    this.warnings.push({
      line: this.where.line,
      handle: this.where.handle,
      message: `${this.where.type} ${this.where.handle}: ${message}`,
    });
  }
}

function common(r: EntityReader, rec: EntityRecord) {
  const base: {
    handle: string;
    line: number;
    layer: string;
    linetype?: string;
    lineweight?: number;
    linetypeScale?: number;
    color?: number;
    extrusion?: { x: number; y: number; z: number };
  } = {
    handle: rec.handle,
    line: rec.line,
    layer: rec.layer,
  };
  // LINE (and MTEXT's insert point) are always in world coordinates; these
  // are not (a DIMENSION's text and block are in its OCS).
  if (
    ["CIRCLE", "ARC", "TEXT", "DIMENSION"].includes(rec.type) &&
    (r.has(210) || r.has(220) || r.has(230))
  ) {
    const e = { x: r.num(210, 0), y: r.num(220, 0), z: r.num(230, 1) };
    if (e.x !== 0 || e.y !== 0 || e.z !== 1) base.extrusion = e;
  }
  if (r.has(6)) base.linetype = r.str(6);
  if (r.has(370)) base.lineweight = r.num(370);
  if (r.has(48)) base.linetypeScale = r.num(48);
  if (r.has(62)) base.color = r.num(62);
  return base;
}

function parseOne(
  tokens: Token[],
  rec: EntityRecord,
  src: EntitySource,
  warnings: DxfWarning[],
): DxfEntity {
  const r = new EntityReader(tokens, src.codes, warnings, rec);
  const base = common(r, rec);
  switch (rec.type) {
    case "LINE":
      return { ...base, type: "LINE", start: r.point(10), end: r.point(11) };
    case "CIRCLE":
    case "ARC": {
      const center = r.point(10);
      const radius = r.num(40);
      if (radius <= 0) r.warn(`radius ${radius} is not positive; it will not be drawn`);
      if (rec.type === "CIRCLE") return { ...base, type: "CIRCLE", center, radius };
      return { ...base, type: "ARC", center, radius, startAngle: r.num(50), endAngle: r.num(51) };
    }
    case "TEXT": {
      const t: TextEntity = {
        ...base,
        type: "TEXT",
        insert: r.point(10),
        height: r.num(40),
        rotation: r.num(50, 0),
        text: r.str(1),
        style: r.str(7, "STANDARD"),
        halign: r.num(72, 0),
        valign: r.num(73, 0),
        widthFactor: r.num(41, 1),
        oblique: r.num(51, 0),
        generation: r.num(71, 0),
      };
      const align = r.optPoint(11);
      if (align) t.alignPoint = align;
      return t;
    }
    case "MTEXT": {
      // Long text is split into 250-character chunks: code 3 (any number), then code 1.
      const text = src.chunks.map((i) => tokens[i]!.value).join("") + r.str(1, "");
      let rotation = r.num(50, 0);
      if (!r.has(50) && r.has(11) && r.has(21)) {
        const dir = r.point(11);
        rotation = (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
      }
      const m: MTextEntity = {
        ...base,
        type: "MTEXT",
        insert: r.point(10),
        height: r.num(40),
        width: r.num(41, 0),
        attachment: r.num(71, 1),
        rotation,
        text,
        style: r.str(7, "STANDARD"),
      };
      return m;
    }
    case "DIMENSION": {
      const flags = r.num(70, 0);
      const d: DimensionEntity = {
        ...base,
        type: "DIMENSION",
        dimType: flags & 7,
        flags,
        style: r.str(3, "STANDARD"),
        defPoint: r.point(10),
      };
      if (r.has(2)) d.block = r.str(2);
      const opt: [keyof DimensionEntity, number][] = [
        ["textMidpoint", 11],
        ["defPoint2", 13],
        ["defPoint3", 14],
        ["defPoint4", 15],
        ["defPoint5", 16],
      ];
      for (const [key, code] of opt) {
        const p = r.optPoint(code);
        if (p) (d as unknown as Record<string, Vec2>)[key] = p;
      }
      if (r.has(1)) d.text = r.str(1);
      if (r.has(42)) d.measurement = r.num(42);
      if (r.has(50)) d.angle = r.num(50);
      const overrides = dimOverrides(tokens, rec);
      if (overrides) d.overrides = overrides;
      return d;
    }
    default:
      throw new Error(`not a supported type: ${rec.type}`);
  }
}

const SUPPORTED = new Set(["LINE", "CIRCLE", "ARC", "TEXT", "MTEXT", "DIMENSION"]);

export interface ParsedEntities {
  entities: DxfEntity[];
  /** Handle -> where the entity's values are in the file. */
  sources: Map<string, EntitySource>;
  skipped: Record<string, number>;
}

/** Sub-records that belong to the entity before them (POLYLINE vertices, INSERT attributes). */
const SUB_RECORDS = new Set(["VERTEX", "SEQEND", "ATTRIB"]);

export function parseEntities(s: DxfStructure, warnings: DxfWarning[]): ParsedEntities {
  const entities: DxfEntity[] = [];
  const sources = new Map<string, EntitySource>();
  const skipped: Record<string, number> = {};
  for (const rec of s.entities) {
    if (!SUPPORTED.has(rec.type)) {
      if (!SUB_RECORDS.has(rec.type)) skipped[rec.type] = (skipped[rec.type] ?? 0) + 1;
      continue;
    }
    const src: EntitySource = { record: rec, ...scanEntity(s.tokens, rec) };
    try {
      entities.push(parseOne(s.tokens, rec, src, warnings));
      sources.set(rec.handle, src);
    } catch (e) {
      if (!(e instanceof InvalidEntity)) throw e;
      warnings.push({
        line: rec.line,
        handle: rec.handle,
        message: `${rec.type} ${rec.handle} could not be read (${e.message}); it is kept in the file but not shown`,
      });
    }
  }
  // One warning for all OCS entities rather than one per entity.
  const ocs = entities.filter((e) => e.extrusion);
  if (ocs.length > 0) {
    const first = ocs
      .slice(0, 5)
      .map((e) => e.handle)
      .join(", ");
    warnings.push({
      handle: ocs[0]!.handle,
      message: `${ocs.length} CIRCLE/ARC/TEXT/DIMENSION entit${ocs.length === 1 ? "y uses" : "ies use"} an extrusion (own coordinate system, e.g. mirrored): ${first}${ocs.length > 5 ? ", ..." : ""}. They are shown as stored and their geometry cannot be edited`,
    });
  }
  return { entities, sources, skipped };
}

function tableReader(s: DxfStructure, rec: RecordSpan, warnings: DxfWarning[]) {
  return new EntityReader(s.tokens, scanEntity(s.tokens, rec).codes, warnings, {
    line: s.tokens[rec.start]!.line,
    handle: "",
    type: rec.type,
  });
}

export function parseLayers(s: DxfStructure, warnings: DxfWarning[]): Layer[] {
  const layers: Layer[] = [];
  for (const rec of s.tables.get("LAYER") ?? []) {
    if (rec.type !== "LAYER") continue;
    const r = tableReader(s, rec, warnings);
    try {
      layers.push({
        name: r.str(2),
        color: r.num(62, 7),
        linetype: r.str(6, ""),
        lineweight: r.num(370, -3),
        frozen: (r.num(70, 0) & 1) === 1,
      });
    } catch (e) {
      if (!(e instanceof InvalidEntity)) throw e;
      warnings.push({
        line: s.tokens[rec.start]!.line,
        message: `LAYER entry could not be read (${e.message})`,
      });
    }
  }
  return layers;
}

export function parseStyles(s: DxfStructure, warnings: DxfWarning[]): TextStyle[] {
  const styles: TextStyle[] = [];
  for (const rec of s.tables.get("STYLE") ?? []) {
    if (rec.type !== "STYLE") continue;
    const r = tableReader(s, rec, warnings);
    try {
      // Flag 1 marks a shape-file entry (used by complex linetypes), not a text style.
      if ((r.num(70, 0) & 1) === 1) continue;
      const style: TextStyle = { name: r.str(2, ""), font: r.str(3, ""), bigFont: r.str(4, "") };
      // TrueType family name: first 1000 string after "1001 ACAD" in the XDATA.
      for (let i = rec.start; i < rec.end - 1; i++) {
        const t = s.tokens[i]!;
        if (t.code === 1001 && t.value.trim() === "ACAD" && s.tokens[i + 1]!.code === 1000) {
          style.family = s.tokens[i + 1]!.value;
          break;
        }
      }
      styles.push(style);
    } catch (e) {
      if (!(e instanceof InvalidEntity)) throw e;
      warnings.push({
        line: s.tokens[rec.start]!.line,
        message: `STYLE entry could not be read (${e.message})`,
      });
    }
  }
  return styles;
}

/**
 * A dimension's own style values: XDATA "1001 ACAD", "1000 DSTYLE", then
 * "1002 {", pairs of (1070 group code, value), "1002 }".
 */
function dimOverrides(tokens: Token[], rec: EntityRecord): Record<string, string> | undefined {
  let i = rec.start + 1;
  while (i < rec.end && !(tokens[i]!.code === 1001 && tokens[i]!.value.trim() === "ACAD")) i++;
  for (; i < rec.end - 1; i++) {
    if (tokens[i]!.code === 1000 && tokens[i]!.value.trim() === "DSTYLE") break;
  }
  if (i >= rec.end - 1 || tokens[i + 1]!.code !== 1002) return undefined;
  const out: Record<string, string> = {};
  for (let j = i + 2; j < rec.end - 1; j += 2) {
    const key = tokens[j]!;
    if (key.code !== 1070) break;
    out[String(Number(key.value.trim()))] = tokens[j + 1]!.value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The DIMSTYLE table. A variable a style does not set takes the header's
 * value ($DIMASZ, ...), then AutoCAD's default.
 */
export function parseDimStyles(s: DxfStructure, warnings: DxfWarning[]): DimStyle[] {
  const base = { ...DIMSTYLE_DEFAULTS };
  for (const [key, name] of Object.entries(DIMSTYLE_HEADER)) {
    const value = s.header.get(name)?.[0];
    if (value) setStyleValue(base, key as keyof typeof DIMSTYLE_HEADER, value.value);
  }
  // R12 has no DIMDEC: dimensions use the drawing's linear precision.
  const luprec = s.header.get("$LUPREC")?.[0];
  if (!s.header.has("$DIMDEC") && luprec) setStyleValue(base, "dec", luprec.value);
  // DIMTXSTY (340) names a text style by its handle.
  const styleNames = new Map<string, string>();
  for (const rec of s.tables.get("STYLE") ?? []) {
    const { codes } = scanEntity(s.tokens, rec);
    const handle = codes.get(5);
    const name = codes.get(2);
    if (handle !== undefined && name !== undefined) {
      styleNames.set(s.tokens[handle]!.value.trim().toUpperCase(), s.tokens[name]!.value);
    }
  }
  const styles: DimStyle[] = [];
  for (const rec of s.tables.get("DIMSTYLE") ?? []) {
    if (rec.type !== "DIMSTYLE") continue;
    const { codes } = scanEntity(s.tokens, rec);
    const name = codes.get(2);
    if (name === undefined) {
      warnings.push({ line: s.tokens[rec.start]!.line, message: "DIMSTYLE entry has no name" });
      continue;
    }
    const style: DimStyle = { ...base, name: s.tokens[name]!.value };
    for (const [code, key] of Object.entries(DIMSTYLE_CODES)) {
      const i = codes.get(Number(code));
      if (i !== undefined) setStyleValue(style, key, s.tokens[i]!.value);
    }
    const txsty = codes.get(340);
    const textStyle =
      txsty === undefined ? undefined : styleNames.get(s.tokens[txsty]!.value.trim().toUpperCase());
    if (textStyle) style.textStyle = textStyle;
    styles.push(style);
  }
  return styles;
}
