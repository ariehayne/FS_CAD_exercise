// The tools that add dimensions, as a small state machine the page drives
// with clicks and the cursor position:
//  - Linear / Aligned: click the first point, the second point, then where
//    the dimension line goes. Linear is horizontal or vertical, whichever the
//    cursor is beyond (as in AutoCAD); aligned runs along the two points.
//  - Radius / Diameter: click a circle or arc, then the side to put it on.
// Points snap to line and arc ends, line middles and centers (see nearestSnap).

import type { DxfEntity, NewDimension, Vec2 } from "@cad/dxf-core";

export type ToolKind = "linear" | "aligned" | "radius" | "diameter";

export interface PointsTool {
  kind: "linear" | "aligned";
  points: Vec2[];
}
export interface CircleTool {
  kind: "radius" | "diameter";
  circle: { center: Vec2; radius: number } | null;
}
export type ToolState = PointsTool | CircleTool;

/** Whether the tool takes points (linear, aligned) rather than a circle. */
export function takesPoints(state: ToolState): state is PointsTool {
  return state.kind === "linear" || state.kind === "aligned";
}

export function startTool(kind: ToolKind): ToolState {
  return kind === "linear" || kind === "aligned" ? { kind, points: [] } : { kind, circle: null };
}

/** What the next click does, for the status line. */
export function prompt(state: ToolState): string {
  if (takesPoints(state)) {
    return [
      "Click the first point",
      "Click the second point",
      "Click where the dimension line goes",
    ][state.points.length]!;
  }
  return state.circle ? "Click the side to put it on" : "Click a circle or arc";
}

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });

/**
 * The dimension the tool would add with the cursor at `at`, or null while
 * it still needs points.
 */
export function preview(state: ToolState, at: Vec2): NewDimension | null {
  if (takesPoints(state)) {
    if (state.points.length < 2) return null;
    const [p1, p2] = state.points as [Vec2, Vec2];
    if (p1.x === p2.x && p1.y === p2.y) return null;
    if (state.kind === "aligned") {
      const v = sub(p2, p1);
      const l = Math.hypot(v.x, v.y);
      const n = { x: -v.y / l, y: v.x / l };
      const offset = (at.x - p1.x) * n.x + (at.y - p1.y) * n.y;
      return { dimType: 1, defPoint: add(p2, mul(n, offset)), defPoint2: p1, defPoint3: p2 };
    }
    // Beyond the points' span sideways: a vertical dimension; otherwise horizontal.
    const mid = mul(add(p1, p2), 0.5);
    const beyondX = Math.abs(at.x - mid.x) - Math.abs(p2.x - p1.x) / 2;
    const beyondY = Math.abs(at.y - mid.y) - Math.abs(p2.y - p1.y) / 2;
    const vertical = beyondX > beyondY;
    return {
      dimType: 0,
      angle: vertical ? 90 : 0,
      defPoint: vertical ? { x: at.x, y: p2.y } : { x: p2.x, y: at.y },
      defPoint2: p1,
      defPoint3: p2,
    };
  }
  if (!state.circle) return null;
  const { center, radius } = state.circle;
  const v = sub(at, center);
  const l = Math.hypot(v.x, v.y);
  const u = l > 0 ? mul(v, 1 / l) : { x: 1, y: 0 };
  const onCircle = add(center, mul(u, radius));
  return state.kind === "radius"
    ? { dimType: 4, defPoint: center, defPoint4: onCircle }
    : { dimType: 3, defPoint: sub(center, mul(u, radius)), defPoint4: onCircle };
}

/**
 * A click at `at` (snapped already), on `entity` (the one under the cursor,
 * for the radius and diameter tools). Returns the next state and, once the
 * last click is in, the dimension to add (the tool then starts over).
 */
export function click(
  state: ToolState,
  at: Vec2,
  entity: DxfEntity | null,
): { state: ToolState; add: NewDimension | null } {
  if (takesPoints(state)) {
    if (state.points.length < 2) {
      const last = state.points.at(-1);
      // The same point twice measures nothing: wait for another.
      if (last && last.x === at.x && last.y === at.y) return { state, add: null };
      return { state: { ...state, points: [...state.points, at] }, add: null };
    }
    return { state: startTool(state.kind), add: preview(state, at) };
  }
  if (!state.circle) {
    if (entity && (entity.type === "CIRCLE" || entity.type === "ARC") && !entity.extrusion) {
      return {
        state: { ...state, circle: { center: entity.center, radius: entity.radius } },
        add: null,
      };
    }
    return { state, add: null };
  }
  return { state: startTool(state.kind), add: preview(state, at) };
}
