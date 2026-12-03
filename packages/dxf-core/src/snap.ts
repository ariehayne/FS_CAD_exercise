// Snapping: the point of an entity a click means, when it is near one:
//  - end: a line's or arc's end;
//  - mid: a line's middle;
//  - center: a circle's or arc's center;
//  - intersection: where two lines, arcs or circles cross.
// The first three are the points dimensions attach to (see
// dimensionEdits.anchorPoints), so a dimension placed on them follows those
// entities. Entities in an OCS (mirrored) are not snapped to.

import { anchorPoints } from "./dimensionEdits";
import type { DxfEntity, Vec2 } from "./model";
import { angleInSweep, distanceTo } from "./pick";

export type SnapKind = "end" | "mid" | "center" | "intersection";

export interface Snap {
  point: Vec2;
  kind: SnapKind;
  /** The entity the point belongs to (for an intersection, the first of the two). */
  handle: string;
}

const KIND: Record<string, SnapKind> = { start: "end", end: "end", mid: "mid", center: "center" };
/** At equal distance the earlier kind wins. */
const RANK: SnapKind[] = ["end", "intersection", "mid", "center"];
const DEG = Math.PI / 180;

/** The snap point nearest to p within `tolerance`, or null. */
export function nearestSnap(
  entities: readonly DxfEntity[],
  p: Vec2,
  tolerance: number,
): Snap | null {
  let best: Snap | null = null;
  let bestDistance = Infinity;
  const consider = (point: Vec2, kind: SnapKind, handle: string) => {
    const d = Math.hypot(point.x - p.x, point.y - p.y);
    if (d > tolerance) return;
    if (d < bestDistance || (d === bestDistance && RANK.indexOf(kind) < RANK.indexOf(best!.kind))) {
      best = { point, kind, handle };
      bestDistance = d;
    }
  };
  // Curves near p: only these can cross near it.
  const near: Curve[] = [];
  for (const e of entities) {
    for (const [key, q] of Object.entries(anchorPoints(e)))
      consider(q, KIND[key] ?? "end", e.handle);
    const c = curveOf(e);
    if (c && distanceTo(e, p) <= tolerance) near.push(c);
  }
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      for (const q of intersections(near[i]!, near[j]!))
        consider(q, "intersection", near[i]!.handle);
    }
  }
  return best;
}

type Curve =
  | { kind: "segment"; handle: string; a: Vec2; b: Vec2 }
  | { kind: "circle"; handle: string; c: Vec2; r: number; sweep?: [number, number] };

function curveOf(e: DxfEntity): Curve | null {
  if (e.extrusion) return null;
  switch (e.type) {
    case "LINE":
      return { kind: "segment", handle: e.handle, a: e.start, b: e.end };
    case "CIRCLE":
      return { kind: "circle", handle: e.handle, c: e.center, r: e.radius };
    case "ARC":
      return {
        kind: "circle",
        handle: e.handle,
        c: e.center,
        r: e.radius,
        sweep: [e.startAngle, e.endAngle],
      };
    default:
      return null;
  }
}

/** Where two curves cross (segments within their ends, arcs within their sweep). */
function intersections(u: Curve, v: Curve): Vec2[] {
  if (u.kind === "segment" && v.kind === "segment") return segmentSegment(u, v);
  if (u.kind === "segment" && v.kind === "circle") return segmentCircle(u, v);
  if (u.kind === "circle" && v.kind === "segment") return segmentCircle(v, u);
  return circleCircle(u as CircleCurve, v as CircleCurve);
}

type SegmentCurve = Extract<Curve, { kind: "segment" }>;
type CircleCurve = Extract<Curve, { kind: "circle" }>;

/** Slack for points computed at a segment's end or an arc's end. */
const EPS = 1e-9;

function onCircle(c: CircleCurve, q: Vec2): boolean {
  if (!c.sweep) return true;
  const a = Math.atan2(q.y - c.c.y, q.x - c.c.x) / DEG;
  // A little slack, so that an arc meeting a line at its end counts.
  return angleInSweep(a, c.sweep[0] - 1e-7, c.sweep[1] + 1e-7);
}

function segmentSegment(s: SegmentCurve, t: SegmentCurve): Vec2[] {
  const r = { x: s.b.x - s.a.x, y: s.b.y - s.a.y };
  const q = { x: t.b.x - t.a.x, y: t.b.y - t.a.y };
  const denom = r.x * q.y - r.y * q.x;
  if (Math.abs(denom) <= EPS * Math.hypot(r.x, r.y) * Math.hypot(q.x, q.y)) return []; // parallel
  const w = { x: t.a.x - s.a.x, y: t.a.y - s.a.y };
  const k = (w.x * q.y - w.y * q.x) / denom;
  const m = (w.x * r.y - w.y * r.x) / denom;
  if (k < -EPS || k > 1 + EPS || m < -EPS || m > 1 + EPS) return [];
  return [{ x: s.a.x + k * r.x, y: s.a.y + k * r.y }];
}

function segmentCircle(s: SegmentCurve, c: CircleCurve): Vec2[] {
  const d = { x: s.b.x - s.a.x, y: s.b.y - s.a.y };
  const f = { x: s.a.x - c.c.x, y: s.a.y - c.c.y };
  const A = d.x * d.x + d.y * d.y;
  if (A === 0) return [];
  const B = 2 * (f.x * d.x + f.y * d.y);
  const C = f.x * f.x + f.y * f.y - c.r * c.r;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return [];
  const root = Math.sqrt(disc);
  const ks = disc === 0 ? [-B / (2 * A)] : [(-B - root) / (2 * A), (-B + root) / (2 * A)];
  return ks
    .filter((k) => k >= -EPS && k <= 1 + EPS)
    .map((k) => ({ x: s.a.x + k * d.x, y: s.a.y + k * d.y }))
    .filter((q) => onCircle(c, q));
}

function circleCircle(u: CircleCurve, v: CircleCurve): Vec2[] {
  const dx = v.c.x - u.c.x;
  const dy = v.c.y - u.c.y;
  const d = Math.hypot(dx, dy);
  if (d === 0 || d > u.r + v.r || d < Math.abs(u.r - v.r)) return [];
  const a = (u.r * u.r - v.r * v.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, u.r * u.r - a * a));
  const m = { x: u.c.x + (a * dx) / d, y: u.c.y + (a * dy) / d };
  const points =
    h === 0
      ? [m]
      : [
          { x: m.x - (h * dy) / d, y: m.y + (h * dx) / d },
          { x: m.x + (h * dy) / d, y: m.y - (h * dx) / d },
        ];
  return points.filter((q) => onCircle(u, q) && onCircle(v, q));
}
