// How dimensions change: their text moved or overridden, the dimension moved,
// and the measured geometry changed under them.
//
// Associativity: a dimension follows an entity whose key point (a line or
// arc end, a line's middle, a circle or arc center) its measured point sits
// on. When an entity changes, every dimension point on one of its key points just before
// the change moves to where that key point is after it; a radius or diameter
// dimension on a circle or arc follows its center and radius. Nothing is
// stored for this: dimensions written by other programs follow the geometry
// they were drawn on, a dimension added on snapped points follows those
// entities, and a dimension moved off its points no longer does.

import { defaultTextMidpoint, dimStyleOf, isLaidOut, measure, type DimContext } from "./dimensions";
import type { DimensionEntity, DxfEntity, Vec2 } from "./model";

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const len = (a: Vec2) => Math.hypot(a.x, a.y);
const mid = (a: Vec2, b: Vec2) => mul(add(a, b), 0.5);
const unit = (a: Vec2): Vec2 | null => {
  const l = len(a);
  return l > 0 ? mul(a, 1 / l) : null;
};
const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
const polar = (c: Vec2, r: number, deg: number): Vec2 => ({
  x: c.x + r * Math.cos((deg * Math.PI) / 180),
  y: c.y + r * Math.sin((deg * Math.PI) / 180),
});

/** Bit 128 of code 70: the text was placed by the user, not where the style puts it. */
export const USER_TEXT = 128;

/**
 * Points coincide: equal up to rounding of the values a file stores (about
 * 1e-9 of the coordinates' size, well above double rounding, so 0.002 units
 * at survey coordinates of 2e6).
 */
export function coincident(a: Vec2, b: Vec2): boolean {
  const scale = Math.max(1, Math.abs(a.x), Math.abs(a.y), Math.abs(b.x), Math.abs(b.y));
  return len(sub(a, b)) <= 1e-9 * scale;
}

/** The named points a dimension can be attached to. */
export function anchorPoints(e: DxfEntity): Record<string, Vec2> {
  if (e.extrusion) return {};
  switch (e.type) {
    case "LINE":
      return { start: e.start, end: e.end, mid: mid(e.start, e.end) };
    case "CIRCLE":
      return { center: e.center };
    case "ARC":
      return {
        center: e.center,
        start: polar(e.center, e.radius, e.startAngle),
        end: polar(e.center, e.radius, e.endAngle),
      };
    default:
      return {};
  }
}

/** Whether a dimension can be changed: one this tool lays out, in the world plane. */
export function isEditableDimension(d: DimensionEntity): boolean {
  return isLaidOut(d) && !d.extrusion;
}

/** After a change of points: text where the style puts it (unless the user placed it), value. */
export function refresh(d: DimensionEntity, ctx: DimContext | undefined): DimensionEntity {
  const out = { ...d };
  if ((d.flags & USER_TEXT) === 0) {
    const at = defaultTextMidpoint(out, dimStyleOf(ctx, out));
    if (at) out.textMidpoint = at;
  }
  // Code 42 holds the raw measurement (before DIMLFAC) where the file has one.
  if (d.measurement !== undefined) out.measurement = measure(out) ?? d.measurement;
  return out;
}

/** The middle of the dimension line (linear) or the circle's center (radial). */
function reference(d: DimensionEntity): Vec2 {
  if (d.dimType === 3 && d.defPoint4) return mid(d.defPoint, d.defPoint4);
  if (d.dimType === 4) return d.defPoint;
  if (d.defPoint2 && d.defPoint3) {
    const dir =
      d.dimType === 1
        ? (unit(sub(d.defPoint3, d.defPoint2)) ?? { x: 1, y: 0 })
        : polar({ x: 0, y: 0 }, 1, d.angle ?? 0);
    const along = (p: Vec2) => add(d.defPoint, mul(dir, dot(sub(p, d.defPoint), dir)));
    return mid(along(d.defPoint2), along(d.defPoint3));
  }
  return d.defPoint;
}

/** Text the user placed moves with the dimension; text placed by the style is placed again. */
function withText(before: DimensionEntity, after: DimensionEntity, ctx: DimContext | undefined) {
  if ((before.flags & USER_TEXT) !== 0 && before.textMidpoint) {
    after.textMidpoint = add(before.textMidpoint, sub(reference(after), reference(before)));
  }
  return refresh(after, ctx);
}

/** A linear or aligned dimension whose measured points moved to p1 and p2. */
function remeasured(d: DimensionEntity, p1: Vec2, p2: Vec2, ctx: DimContext | undefined) {
  const old1 = d.defPoint2!;
  const old2 = d.defPoint3!;
  let base: Vec2;
  if (d.dimType === 1) {
    // Aligned: the dimension line keeps its distance from the measured points.
    const n0 = perp(unit(sub(old2, old1)) ?? { x: 1, y: 0 });
    const n1 = perp(unit(sub(p2, p1)) ?? unit(sub(old2, old1)) ?? { x: 1, y: 0 });
    base = add(p2, mul(n1, dot(sub(d.defPoint, old2), n0)));
  } else {
    // Rotated: the dimension line goes where the second point takes it.
    base = add(d.defPoint, sub(p2, old2));
  }
  return withText(d, { ...d, defPoint: base, defPoint2: p1, defPoint3: p2 }, ctx);
}

/**
 * The dimension after `before` became `after` (null: deleted), when it is
 * attached to that entity; null when it is not.
 */
export function follow(
  d: DimensionEntity,
  before: DxfEntity,
  after: DxfEntity | null,
  ctx: DimContext | undefined,
): DimensionEntity | null {
  if (!after || !isEditableDimension(d)) return null;
  const was = anchorPoints(before);
  const now = anchorPoints(after);
  const radiusOf = (e: DxfEntity) => ("radius" in e ? e.radius : 0);
  const unchanged =
    radiusOf(before) === radiusOf(after) &&
    Object.entries(was).every(([k, p]) => now[k] && now[k].x === p.x && now[k].y === p.y);
  if (unchanged) return null;
  if (d.dimType === 0 || d.dimType === 1) {
    if (!d.defPoint2 || !d.defPoint3) return null;
    // Moved by as much as the key point it is on: it may sit a rounding error off it.
    const moveTo = (p: Vec2) => {
      for (const [key, q] of Object.entries(was)) {
        if (coincident(p, q) && now[key]) return add(p, sub(now[key], q));
      }
      return p;
    };
    const p1 = moveTo(d.defPoint2);
    const p2 = moveTo(d.defPoint3);
    const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;
    if (same(p1, d.defPoint2) && same(p2, d.defPoint3)) return null;
    return remeasured(d, p1, p2, ctx);
  }
  // Radius and diameter: on a circle or arc with the same center and radius.
  if ((before.type !== "CIRCLE" && before.type !== "ARC") || before.extrusion) return null;
  if (after.type !== before.type || !d.defPoint4) return null;
  const center = d.dimType === 4 ? d.defPoint : mid(d.defPoint, d.defPoint4);
  const radius =
    d.dimType === 4 ? len(sub(d.defPoint4, d.defPoint)) : len(sub(d.defPoint4, d.defPoint)) / 2;
  if (!coincident(center, before.center)) return null;
  if (Math.abs(radius - before.radius) > 1e-6 * Math.max(1, radius)) return null;
  const u = unit(sub(d.defPoint4, center)) ?? { x: 1, y: 0 };
  const c = add(center, sub(after.center, before.center));
  const r = radius + (after.radius - before.radius);
  // An arc's ends moved, but not its center or radius: nothing to follow.
  if (c.x === center.x && c.y === center.y && r === radius) return null;
  const p = add(c, mul(u, r));
  const moved: DimensionEntity =
    d.dimType === 4
      ? { ...d, defPoint: c, defPoint4: p }
      : { ...d, defPoint: add(c, mul(u, -r)), defPoint4: p };
  return withText(d, moved, ctx);
}

/** The dimension moved as a whole (it leaves the points it was attached to). */
export function moveDimension(d: DimensionEntity, dx: number, dy: number): DimensionEntity {
  const shift = (p: Vec2 | undefined) => (p ? { x: p.x + dx, y: p.y + dy } : undefined);
  const out: DimensionEntity = { ...d, defPoint: shift(d.defPoint)! };
  for (const key of ["textMidpoint", "defPoint2", "defPoint3", "defPoint4", "defPoint5"] as const) {
    if (d[key]) out[key] = shift(d[key]);
  }
  return out;
}

/**
 * The text moved to `to`. A radius or diameter dimension turns to point at
 * it, as in AutoCAD; a diameter only when the text is outside the circle.
 */
export function moveText(
  d: DimensionEntity,
  to: Vec2,
  ctx: DimContext | undefined,
): DimensionEntity {
  const out: DimensionEntity = { ...d, textMidpoint: to, flags: d.flags | USER_TEXT };
  if ((d.dimType === 3 || d.dimType === 4) && d.defPoint4) {
    const center = d.dimType === 4 ? d.defPoint : mid(d.defPoint, d.defPoint4);
    const radius = len(sub(d.defPoint4, center));
    const u = unit(sub(to, center));
    if (u && (d.dimType === 4 || len(sub(to, center)) > radius)) {
      out.defPoint4 = add(center, mul(u, radius));
      if (d.dimType === 3) out.defPoint = add(center, mul(u, -radius));
    }
  }
  return refresh(out, ctx);
}

/** What an addDimension command gives: the DXF definition points. */
export interface NewDimension {
  /** 0 linear (rotated by `angle`), 1 aligned, 3 diameter, 4 radius. */
  dimType: number;
  /** 0, 1: a point on the dimension line. 3: a point on the circle. 4: the center. */
  defPoint: Vec2;
  /** 0, 1: the two measured points. */
  defPoint2?: Vec2;
  defPoint3?: Vec2;
  /** 3: the opposite point on the circle. 4: a point on it. */
  defPoint4?: Vec2;
  /** 0: the dimension line's direction, degrees. */
  angle?: number;
  layer?: string;
  style?: string;
}

/** Context new dimensions take their style and layer from. */
export interface NewDimensionContext extends DimContext {
  dimStyle?: string;
  currentLayer?: string;
}

/** A dimension that is not in the file yet. Its `line` is 0: the viewer has never drawn it. */
export function newDimension(
  handle: string,
  spec: NewDimension,
  ctx: NewDimensionContext | undefined,
): DimensionEntity {
  // The current style when the file has it, else its Standard one.
  const has = (name: string | undefined) =>
    name !== undefined &&
    (ctx?.dimStyles.some((s) => s.name.toLowerCase() === name.toLowerCase()) ?? true);
  const style =
    spec.style ??
    (has(ctx?.dimStyle) ? ctx!.dimStyle! : undefined) ??
    ctx?.dimStyles.find((s) => s.name.toLowerCase() === "standard")?.name ??
    "Standard";
  const d: DimensionEntity = {
    type: "DIMENSION",
    handle,
    line: 0,
    layer: spec.layer ?? ctx?.currentLayer ?? "0",
    dimType: spec.dimType,
    // 32: the block is this dimension's own.
    flags: spec.dimType | 32,
    style,
    defPoint: spec.defPoint,
  };
  for (const key of ["defPoint2", "defPoint3", "defPoint4"] as const) {
    if (spec[key]) d[key] = spec[key];
  }
  if (spec.dimType === 0) d.angle = spec.angle ?? 0;
  return refresh(d, ctx);
}
