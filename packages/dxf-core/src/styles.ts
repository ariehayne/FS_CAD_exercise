// Lineweights and linetypes: the LTYPE table, and what an entity's own
// values (often ByLayer) come to.
//
// Lineweight (code 370, 1/100 mm): -1 ByLayer, -2 ByBlock, -3 the drawing's
// default ($LWDEFAULT). Linetype (code 6): a name, BYLAYER or BYBLOCK; the
// pattern is scaled by $LTSCALE and the entity's own scale (code 48).
// ByBlock only means something inside a block; for model-space entities it
// is the default weight and a continuous line, as AutoCAD shows them.

import type { DxfEntity, DxfDocumentJson, Linetype } from "./model";
import type { DxfStructure } from "./structure";
import type { DxfWarning } from "./tokenizer";

export const LW_BYLAYER = -1;
export const LW_BYBLOCK = -2;
export const LW_DEFAULT = -3;

export function parseLinetypes(s: DxfStructure, warnings: DxfWarning[]): Linetype[] {
  const result: Linetype[] = [];
  for (const rec of s.tables.get("LTYPE") ?? []) {
    if (rec.type !== "LTYPE") continue;
    const lt: Linetype = { name: "", description: "", pattern: [], complex: false };
    for (let i = rec.start + 1; i < rec.end; i++) {
      const t = s.tokens[i]!;
      if (t.code === 102) continue; // {ACAD_REACTORS ... }: the codes inside are not ours
      if (t.code >= 1000) break; // XDATA
      const n = Number(t.value.trim());
      if (t.code === 2 && !lt.name) lt.name = t.value.trim();
      else if (t.code === 3 && !lt.description) lt.description = t.value;
      else if (t.code === 49 && Number.isFinite(n)) lt.pattern.push(n);
      else if (t.code === 74 && n !== 0) lt.complex = true;
    }
    if (!lt.name) {
      warnings.push({ line: s.tokens[rec.start]!.line, message: "LTYPE entry without a name" });
      continue;
    }
    result.push(lt);
  }
  return result;
}

export interface LineStyle {
  /** Lineweight in 1/100 mm, resolved (>= 0). */
  lineweight: number;
  lineweightFrom: "entity" | "layer" | "default";
  /** Linetype name, resolved ("CONTINUOUS" for a solid line). */
  linetype: string;
  linetypeFrom: "entity" | "layer" | "default";
  /** Dash pattern in drawing units, scaled; empty for a solid line. */
  pattern: number[];
}

const upper = (s: string | undefined) => (s ?? "").trim().toUpperCase();

export function lineStyle(doc: DxfDocumentJson, e: DxfEntity): LineStyle {
  const layer = doc.layers.find((l) => l.name === e.layer);
  const byDefault = doc.lwdefault >= 0 ? doc.lwdefault : 25;

  let lineweight = e.lineweight ?? LW_BYLAYER;
  let lineweightFrom: LineStyle["lineweightFrom"] = "entity";
  if (lineweight === LW_BYLAYER) {
    lineweight = layer?.lineweight ?? LW_DEFAULT;
    lineweightFrom = "layer";
  }
  if (lineweight < 0) {
    lineweight = byDefault;
    lineweightFrom = "default";
  }

  let name = upper(e.linetype) || "BYLAYER";
  let linetypeFrom: LineStyle["linetypeFrom"] = "entity";
  if (name === "BYLAYER") {
    name = upper(layer?.linetype) || "CONTINUOUS";
    linetypeFrom = "layer";
  }
  if (name === "BYBLOCK" || name === "BYLAYER") {
    name = "CONTINUOUS";
    linetypeFrom = "default";
  }
  const lt = doc.linetypes.find((l) => upper(l.name) === name);
  const scale = doc.ltscale * (e.linetypeScale ?? 1);
  const pattern =
    lt && lt.pattern.some((x) => x !== 0) && scale > 0 ? lt.pattern.map((x) => x * scale) : [];
  return { lineweight, lineweightFrom, linetype: lt?.name ?? name, linetypeFrom, pattern };
}

/** Millimetres per drawing unit for $INSUNITS; unitless drawings are taken as millimetres. */
export function mmPerUnit(units: number | undefined): number {
  const mm: Record<number, number> = {
    1: 25.4,
    2: 304.8,
    3: 1609344,
    4: 1,
    5: 10,
    6: 1000,
    7: 1e6,
    8: 25.4e-6,
    9: 0.0254,
    10: 914.4,
    11: 1e-7,
    12: 1e-6,
    13: 1e-3,
    14: 100,
    15: 1e4,
    16: 1e5,
    17: 1e12,
    18: 1.495978707e14,
    19: 9.4607304725808e18,
    20: 3.085677581491367e19,
  };
  return mm[units ?? 0] ?? 1;
}
