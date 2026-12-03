// Edit commands. The browser keeps the list (undo/redo walk it) and sends it
// to the server on save. applyCommands is pure and shared: the browser uses it
// to show edits at once, the server uses it to know what to write.

import {
  follow,
  isEditableDimension,
  moveDimension,
  moveText,
  newDimension,
  refresh,
  type NewDimension,
  type NewDimensionContext,
} from "./dimensionEdits";
import { badEntity, newEntity, type NewEntity, type NewEntityContext } from "./entityEdits";
import type { DimensionEntity, DxfEntity, Vec2 } from "./model";

export type EditCommand =
  | { kind: "move"; handle: string; dx: number; dy: number }
  | { kind: "delete"; handle: string }
  | { kind: "setProp"; handle: string; prop: string; value: number | string | Vec2 }
  /** Puts a dimension's text (its middle) at `to`. */
  | { kind: "moveDimText"; handle: string; to: Vec2 }
  /**
   * Adds a dimension. `handle` is the editor's name for it until it is saved
   * (the file then gives it a real one); it must not be a handle in use.
   */
  | { kind: "addDimension"; handle: string; dimension: NewDimension }
  /** Adds a LINE, CIRCLE or TEXT; `handle` as for addDimension. */
  | { kind: "addEntity"; handle: string; entity: NewEntity };

export type { NewDimension } from "./dimensionEdits";
export type { NewEntity } from "./entityEdits";

/** What edits take from the drawing: dimension styles, current layer and styles. */
export interface EditContext extends NewDimensionContext, NewEntityContext {}
export class EditError extends Error {}

/**
 * number; positive number; point; one-line TEXT value (AutoCAD limit 255
 * characters); MTEXT content (no limit, it is chunked); table name such as
 * a layer (non-empty, at most 255 characters, none of <>/\":;?*|,=`).
 */
type ValueKind = "number" | "positive" | "vec2" | "text" | "mtext" | "name";

/** The properties the side panel may edit, per type, and what value each takes. */
export const EDITABLE: Record<string, Record<string, ValueKind>> = {
  LINE: { layer: "name", start: "vec2", end: "vec2" },
  CIRCLE: { layer: "name", center: "vec2", radius: "positive" },
  ARC: {
    layer: "name",
    center: "vec2",
    radius: "positive",
    startAngle: "number",
    endAngle: "number",
  },
  TEXT: { layer: "name", insert: "vec2", text: "text", height: "positive" },
  MTEXT: { layer: "name", insert: "vec2", text: "mtext", height: "positive" },
  // The text override: "<>" stands for the measured value, "" is the value alone.
  DIMENSION: { layer: "name", text: "text" },
};

/** Final state per touched handle: the edited entity, or null when deleted. */
export type EditResult = Map<string, DxfEntity | null>;

const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function checkValue(kind: ValueKind, v: unknown, what: string): void {
  const ok =
    kind === "number"
      ? isFiniteNumber(v)
      : kind === "positive"
        ? isFiniteNumber(v) && v > 0
        : kind === "vec2"
          ? typeof v === "object" &&
            v !== null &&
            isFiniteNumber((v as Vec2).x) &&
            isFiniteNumber((v as Vec2).y)
          : typeof v === "string";
  if (!ok) throw new EditError(`${what}: invalid value ${JSON.stringify(v)} (expected ${kind})`);
  if (typeof v !== "string") return;
  // A DXF value is a single line; a line break or other control character would corrupt it.
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  if (/[\x00-\x1f\x7f]/.test(v)) {
    throw new EditError(
      `${what}: line breaks and control characters are not allowed (MTEXT uses \\P)`,
    );
  }
  const length = Array.from(v).length;
  if (kind === "text" && length > 255) {
    throw new EditError(`${what}: TEXT is limited to 255 characters (use MTEXT for longer text)`);
  }
  if (kind === "name") {
    if (v.trim() === "" || length > 255)
      throw new EditError(`${what}: name must be 1-255 characters`);
    if (/[<>/\\":;?*|,=`]/.test(v))
      throw new EditError(`${what}: name may not contain <>/\\":;?*|,=\``);
  }
}

const shift = (p: Vec2, dx: number, dy: number): Vec2 => ({ x: p.x + dx, y: p.y + dy });

function moved(e: DxfEntity, dx: number, dy: number): DxfEntity {
  switch (e.type) {
    case "LINE":
      return { ...e, start: shift(e.start, dx, dy), end: shift(e.end, dx, dy) };
    case "CIRCLE":
    case "ARC":
      return { ...e, center: shift(e.center, dx, dy) };
    case "TEXT":
      return {
        ...e,
        insert: shift(e.insert, dx, dy),
        ...(e.alignPoint ? { alignPoint: shift(e.alignPoint, dx, dy) } : {}),
      };
    case "MTEXT":
      return { ...e, insert: shift(e.insert, dx, dy) };
    case "DIMENSION":
      return moveDimension(e, dx, dy);
  }
}

/** Huge moves can overflow to Infinity, which cannot be written to DXF. */
function finite<T extends DxfEntity>(e: T, where: string): T {
  const points = Object.values(e).filter(
    (v): v is Vec2 => typeof v === "object" && v !== null && "x" in v,
  );
  if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    throw new EditError(`${where}: the result is too far away to store`);
  }
  return e;
}

const isPoint = (v: unknown): v is Vec2 =>
  typeof v === "object" &&
  v !== null &&
  isFiniteNumber((v as Vec2).x) &&
  isFiniteNumber((v as Vec2).y);

/** Checks an addDimension command's dimension; returns the problem, or null. */
function badDimension(dim: NewDimension | undefined): string | null {
  if (typeof dim !== "object" || dim === null) return "no dimension given";
  if (![0, 1, 3, 4].includes(dim.dimType)) return `dimension type ${dim.dimType} cannot be added`;
  const points =
    dim.dimType === 0 || dim.dimType === 1
      ? [dim.defPoint, dim.defPoint2, dim.defPoint3]
      : [dim.defPoint, dim.defPoint4];
  if (!points.every(isPoint)) return "its points must be numbers";
  // Far beyond any drawing; past this the layout's lengths overflow.
  if (points.some((p) => Math.abs(p!.x) > 1e12 || Math.abs(p!.y) > 1e12))
    return "its points must be within ±1e12";
  const [a, b] =
    dim.dimType <= 1 ? [dim.defPoint2!, dim.defPoint3!] : [dim.defPoint, dim.defPoint4!];
  if (a.x === b.x && a.y === b.y) return "it measures nothing (its two points are the same)";
  if (dim.angle !== undefined && !isFiniteNumber(dim.angle)) return "its angle must be a number";
  return null;
}

interface Lookup {
  original: Map<string, DxfEntity>;
  dimensionHandles: string[];
}
// The editor applies its commands to the same entities on every change (and
// every drag move): their lookup is built once per array.
const lookups = new WeakMap<readonly DxfEntity[], Lookup>();

function lookup(entities: readonly DxfEntity[]): Lookup {
  let l = lookups.get(entities);
  if (!l) {
    l = {
      original: new Map(entities.map((e) => [e.handle, e])),
      dimensionHandles: entities.filter((e) => e.type === "DIMENSION").map((e) => e.handle),
    };
    lookups.set(entities, l);
  }
  return l;
}

/**
 * Applies commands in order to the parsed entities. Returns only the entities
 * the commands touched, added ones last. Throws EditError for a command that
 * cannot apply. `ctx` gives the dimension styles (to lay dimensions out
 * again) and the styles and layer new dimensions and entities take.
 */
export function applyCommands(
  entities: readonly DxfEntity[],
  commands: readonly EditCommand[],
  ctx?: EditContext,
): EditResult {
  const { original, dimensionHandles } = lookup(entities);
  const result: EditResult = new Map();
  // Added dimensions join these, so a copy.
  const dimensions = [...dimensionHandles];
  const state = (handle: string) =>
    result.has(handle) ? result.get(handle) : original.get(handle);

  /** Sets an entity's new state, and moves the dimensions attached to it. */
  const set = (handle: string, before: DxfEntity, after: DxfEntity | null) => {
    result.set(handle, after);
    if (before.type === "DIMENSION") return;
    for (const h of dimensions) {
      const d = state(h) as DimensionEntity | null | undefined;
      if (!d) continue;
      const moved = follow(d, before, after, ctx);
      if (moved) result.set(h, moved);
    }
  };

  commands.forEach((cmd, i) => {
    const where = `command ${i + 1} (${cmd.kind} ${cmd.handle})`;
    if (cmd.kind === "addDimension" || cmd.kind === "addEntity") {
      if (typeof cmd.handle !== "string" || cmd.handle.trim() === "")
        throw new EditError(`${where}: a new entity needs a handle`);
      if (state(cmd.handle) !== undefined)
        throw new EditError(`${where}: the handle is already in use`);
    }
    if (cmd.kind === "addEntity") {
      const problem = badEntity(cmd.entity);
      if (problem) throw new EditError(`${where}: ${problem}`);
      const e = cmd.entity;
      if (e.layer !== undefined) checkValue("name", e.layer, `${where} layer`);
      if (e.type === "TEXT") {
        checkValue("text", e.text, `${where} text`);
        if (e.style !== undefined) {
          checkValue("name", e.style, `${where} style`);
          if (
            ctx?.styles &&
            !ctx.styles.some((s) => s.name.toLowerCase() === e.style!.toLowerCase())
          )
            throw new EditError(`${where}: the drawing has no text style ${e.style}`);
        }
      }
      result.set(cmd.handle, newEntity(cmd.handle, e, ctx));
      return;
    }
    if (cmd.kind === "addDimension") {
      const problem = badDimension(cmd.dimension);
      if (problem) throw new EditError(`${where}: ${problem}`);
      if (cmd.dimension.layer !== undefined)
        checkValue("name", cmd.dimension.layer, `${where} layer`);
      if (cmd.dimension.style !== undefined) {
        checkValue("name", cmd.dimension.style, `${where} style`);
        if (
          ctx &&
          !ctx.dimStyles.some((s) => s.name.toLowerCase() === cmd.dimension.style!.toLowerCase())
        )
          throw new EditError(
            `${where}: the drawing has no dimension style ${cmd.dimension.style}`,
          );
      }
      result.set(cmd.handle, finite(newDimension(cmd.handle, cmd.dimension, ctx), where));
      dimensions.push(cmd.handle);
      return;
    }
    const current = state(cmd.handle);
    if (current === undefined)
      throw new EditError(`${where}: no supported entity with this handle`);
    if (current === null)
      throw new EditError(`${where}: the entity was deleted by an earlier command`);
    const dimensionOnly = (what: string): DimensionEntity => {
      if (current.type !== "DIMENSION") throw new EditError(`${where}: not a dimension`);
      if (!isEditableDimension(current)) {
        throw new EditError(
          `${where}: ${what} is supported for linear, aligned, radius and diameter dimensions in the drawing plane only`,
        );
      }
      return current;
    };

    switch (cmd.kind) {
      case "delete":
        set(cmd.handle, current, null);
        return;
      case "move":
        if (current.extrusion)
          throw new EditError(`${where}: entities with an extrusion (OCS) cannot be moved`);
        if (!isFiniteNumber(cmd.dx) || !isFiniteNumber(cmd.dy))
          throw new EditError(`${where}: dx and dy must be numbers`);
        if (current.type === "DIMENSION") dimensionOnly("moving");
        set(cmd.handle, current, finite(moved(current, cmd.dx, cmd.dy), where));
        return;
      case "moveDimText": {
        const d = dimensionOnly("moving the text");
        if (!isPoint(cmd.to)) throw new EditError(`${where}: the text position must be a point`);
        set(cmd.handle, current, finite(moveText(d, cmd.to, ctx), where));
        return;
      }
      case "setProp": {
        const kind = EDITABLE[current.type]?.[cmd.prop];
        if (!kind) throw new EditError(`${where}: ${current.type}.${cmd.prop} cannot be edited`);
        checkValue(kind, cmd.value, `${where} ${cmd.prop}`);
        if (current.extrusion && cmd.prop !== "layer" && cmd.prop !== "text") {
          throw new EditError(
            `${where}: the geometry of entities with an extrusion (OCS) cannot be edited`,
          );
        }
        if (
          (current.type === "TEXT" || current.type === "MTEXT") &&
          cmd.prop === "text" &&
          (cmd.value as string).trim() === ""
        ) {
          // It would be invisible, and so hard to find again.
          throw new EditError(`${where}: text cannot be empty (delete the entity instead)`);
        }
        if (current.type === "DIMENSION" && cmd.prop === "text") {
          const d = dimensionOnly("changing the text");
          set(cmd.handle, current, refresh({ ...d, text: cmd.value as string }, ctx));
          return;
        }
        // Text that is not left/baseline aligned is placed by its alignment
        // point (11/21); readers recompute 10/20 from it. Changing only the
        // insert point would not move it, so treat it as a move.
        if (
          current.type === "TEXT" &&
          cmd.prop === "insert" &&
          current.alignPoint &&
          (current.halign !== 0 || current.valign !== 0)
        ) {
          const to = cmd.value as Vec2;
          const dx = to.x - current.insert.x;
          set(cmd.handle, current, finite(moved(current, dx, to.y - current.insert.y), where));
          return;
        }
        set(cmd.handle, current, { ...current, [cmd.prop]: cmd.value } as DxfEntity);
        return;
      }
      default:
        throw new EditError(`${where}: unknown command`);
    }
  });
  return result;
}
