// Edit commands. The browser keeps the list (undo/redo walk it) and sends it
// to the server on save. applyCommands is pure and shared: the browser uses it
// to show edits at once, the server uses it to know what to write.

import type { DxfEntity, Vec2 } from "./model";

export type EditCommand =
  | { kind: "move"; handle: string; dx: number; dy: number }
  | { kind: "delete"; handle: string }
  | { kind: "setProp"; handle: string; prop: string; value: number | string | Vec2 };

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
  DIMENSION: { layer: "name" },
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
      // Its drawing lives in an anonymous block that must be rebuilt too (Phase 7).
      throw new EditError(`DIMENSION ${e.handle}: moving dimensions is not supported yet`);
  }
}

/** Huge moves can overflow to Infinity, which cannot be written to DXF. */
function finite(e: DxfEntity, where: string): DxfEntity {
  const points = Object.values(e).filter((v): v is Vec2 => typeof v === "object" && v !== null);
  if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    throw new EditError(`${where}: the result is too far away to store`);
  }
  return e;
}

/**
 * Applies commands in order to the parsed entities. Returns only the entities
 * the commands touched. Throws EditError for a command that cannot apply.
 */
export function applyCommands(
  entities: readonly DxfEntity[],
  commands: readonly EditCommand[],
): EditResult {
  const original = new Map(entities.map((e) => [e.handle, e]));
  const result: EditResult = new Map();

  commands.forEach((cmd, i) => {
    const where = `command ${i + 1} (${cmd.kind} ${cmd.handle})`;
    const current = result.has(cmd.handle) ? result.get(cmd.handle) : original.get(cmd.handle);
    if (current === undefined)
      throw new EditError(`${where}: no supported entity with this handle`);
    if (current === null)
      throw new EditError(`${where}: the entity was deleted by an earlier command`);

    switch (cmd.kind) {
      case "delete":
        result.set(cmd.handle, null);
        return;
      case "move":
        if (current.extrusion)
          throw new EditError(`${where}: entities with an extrusion (OCS) cannot be moved`);
        if (!isFiniteNumber(cmd.dx) || !isFiniteNumber(cmd.dy))
          throw new EditError(`${where}: dx and dy must be numbers`);
        result.set(cmd.handle, finite(moved(current, cmd.dx, cmd.dy), where));
        return;
      case "setProp": {
        const kind = EDITABLE[current.type]?.[cmd.prop];
        if (!kind) throw new EditError(`${where}: ${current.type}.${cmd.prop} cannot be edited`);
        checkValue(kind, cmd.value, `${where} ${cmd.prop}`);
        if (current.extrusion && cmd.prop !== "layer" && cmd.prop !== "text") {
          throw new EditError(
            `${where}: the geometry of entities with an extrusion (OCS) cannot be edited`,
          );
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
          result.set(cmd.handle, finite(moved(current, dx, to.y - current.insert.y), where));
          return;
        }
        result.set(cmd.handle, { ...current, [cmd.prop]: cmd.value } as DxfEntity);
        return;
      }
      default:
        throw new EditError(`${where}: unknown command`);
    }
  });
  return result;
}
