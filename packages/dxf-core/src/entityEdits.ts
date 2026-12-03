// New entities drawn in the editor: a LINE, CIRCLE or TEXT that is not in the
// file yet. Like an added dimension it lives in the edit commands until the
// file is saved, where it is written at the end of the ENTITIES section.

import type { DxfEntity, TextStyle, Vec2 } from "./model";

export type NewEntity =
  | { type: "LINE"; start: Vec2; end: Vec2; layer?: string }
  | { type: "CIRCLE"; center: Vec2; radius: number; layer?: string }
  | {
      type: "TEXT";
      /** Left end of the baseline. */
      insert: Vec2;
      text: string;
      height: number;
      /** Degrees; 0 when absent. */
      rotation?: number;
      layer?: string;
      style?: string;
    };

/** What new entities take from the drawing: its current layer and text style. */
export interface NewEntityContext {
  currentLayer?: string;
  styles?: readonly TextStyle[];
  /** $TEXTSTYLE: the style new text uses. */
  textStyle?: string;
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPoint = (v: unknown): v is Vec2 =>
  typeof v === "object" && v !== null && isNumber((v as Vec2).x) && isNumber((v as Vec2).y);

/** Checks an addEntity command's entity, apart from its text and names; returns the problem, or null. */
export function badEntity(e: NewEntity | undefined): string | null {
  if (typeof e !== "object" || e === null) return "no entity given";
  const points =
    e.type === "LINE"
      ? [e.start, e.end]
      : e.type === "CIRCLE"
        ? [e.center]
        : e.type === "TEXT"
          ? [e.insert]
          : null;
  if (!points) return `${String((e as { type?: unknown }).type)} cannot be added`;
  if (!points.every(isPoint)) return "its points must be numbers";
  // As for dimensions: far beyond any drawing.
  if (points.some((p) => Math.abs(p.x) > 1e12 || Math.abs(p.y) > 1e12))
    return "its points must be within ±1e12";
  switch (e.type) {
    case "LINE":
      if (e.start.x === e.end.x && e.start.y === e.end.y)
        return "its start and end are the same point";
      return null;
    case "CIRCLE":
      return isNumber(e.radius) && e.radius > 0 && e.radius <= 1e12
        ? null
        : "its radius must be a positive number";
    case "TEXT":
      if (typeof e.text !== "string" || e.text.trim() === "") return "it has no text";
      if (!(isNumber(e.height) && e.height > 0 && e.height <= 1e12))
        return "its height must be a positive number";
      if (e.rotation !== undefined && !isNumber(e.rotation)) return "its rotation must be a number";
      return null;
  }
}

/** The text style new text takes: the drawing's current one, else Standard, else its first. */
export function newTextStyle(ctx: NewEntityContext | undefined): string {
  const styles = ctx?.styles ?? [];
  const find = (name: string | undefined) =>
    name === undefined
      ? undefined
      : styles.find((s) => s.name.toLowerCase() === name.toLowerCase());
  return find(ctx?.textStyle)?.name ?? find("Standard")?.name ?? styles[0]?.name ?? "Standard";
}

/** An entity that is not in the file yet. Its `line` is 0: the viewer has never drawn it. */
export function newEntity(
  handle: string,
  spec: NewEntity,
  ctx: NewEntityContext | undefined,
): DxfEntity {
  const base = { handle, line: 0, layer: spec.layer ?? ctx?.currentLayer ?? "0" };
  switch (spec.type) {
    case "LINE":
      return { ...base, type: "LINE", start: spec.start, end: spec.end };
    case "CIRCLE":
      return { ...base, type: "CIRCLE", center: spec.center, radius: spec.radius };
    case "TEXT":
      return {
        ...base,
        type: "TEXT",
        insert: spec.insert,
        height: spec.height,
        rotation: spec.rotation ?? 0,
        text: spec.text,
        style: spec.style ?? newTextStyle(ctx),
        halign: 0,
        valign: 0,
        widthFactor: 1,
        oblique: 0,
        generation: 0,
      };
  }
}
