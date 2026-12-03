// The tools that add to the drawing, as a small state machine the page drives
// with clicks and the cursor position:
//  - Line: click its start, then its end.
//  - Circle: click its center, then a point on it.
//  - Text: click where it starts (the left end of its baseline); it is added
//    with a placeholder text, selected, to type the real one in the panel.
//  - Linear / Aligned dimension: click the first point, the second point,
//    then where the dimension line goes. Linear is horizontal or vertical,
//    whichever the cursor is beyond (as in AutoCAD); aligned runs along the
//    two points.
//  - Radius / Diameter dimension: click a circle or arc, then the side to put it on.
// Points snap to line and arc ends, line middles, centers and intersections
// (see nearestSnap).

import type { DxfEntity, NewDimension, NewEntity, Vec2 } from "@cad/dxf-core";

export type ToolKind = "line" | "circle" | "text" | "linear" | "aligned" | "radius" | "diameter";

export interface PointsTool {
  kind: "line" | "circle" | "text" | "linear" | "aligned";
  points: Vec2[];
}
export interface CircleTool {
  kind: "radius" | "diameter";
  circle: { center: Vec2; radius: number } | null;
}
export type ToolState = PointsTool | CircleTool;

/** What a tool adds: the command, without the handle the page gives it. */
export type Addition =
  { kind: "addDimension"; dimension: NewDimension } | { kind: "addEntity"; entity: NewEntity };

/** What new text starts as, until it is typed in the panel. */
export const PLACEHOLDER_TEXT = "Text";

/** Whether the tool takes points rather than a circle. */
export function takesPoints(state: ToolState): state is PointsTool {
  return state.kind !== "radius" && state.kind !== "diameter";
}

export function startTool(kind: ToolKind): ToolState {
  return kind === "radius" || kind === "diameter" ? { kind, circle: null } : { kind, points: [] };
}

/** How many clicks a points tool takes. */
const CLICKS: Record<PointsTool["kind"], number> = {
  text: 1,
  line: 2,
  circle: 2,
  linear: 3,
  aligned: 3,
};

/** What the next click does, for the status line. */
export function prompt(state: ToolState): string {
  switch (state.kind) {
    case "text":
      return "Click where the text starts";
    case "line":
      return ["Click the line's start", "Click its end"][state.points.length]!;
    case "circle":
      return ["Click the circle's center", "Click a point on it"][state.points.length]!;
    case "linear":
    case "aligned":
      return [
        "Click the first point",
        "Click the second point",
        "Click where the dimension line goes",
      ][state.points.length]!;
    default:
      return state.circle ? "Click the side to put it on" : "Click a circle or arc";
  }
}

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const same = (a: Vec2, b: Vec2) => a.x === b.x && a.y === b.y;

/**
 * What the tool would add with the cursor at `at`, or null while it still
 * needs points. `textHeight` is the height new text takes.
 */
export function preview(state: ToolState, at: Vec2, textHeight = 2.5): Addition | null {
  const entity = (e: NewEntity): Addition => ({ kind: "addEntity", entity: e });
  const dimension = (d: NewDimension): Addition => ({ kind: "addDimension", dimension: d });
  if (!takesPoints(state)) {
    if (!state.circle) return null;
    const { center, radius } = state.circle;
    const v = sub(at, center);
    const l = Math.hypot(v.x, v.y);
    const u = l > 0 ? mul(v, 1 / l) : { x: 1, y: 0 };
    const onCircle = add(center, mul(u, radius));
    return dimension(
      state.kind === "radius"
        ? { dimType: 4, defPoint: center, defPoint4: onCircle }
        : { dimType: 3, defPoint: sub(center, mul(u, radius)), defPoint4: onCircle },
    );
  }
  const [p1, p2] = state.points;
  switch (state.kind) {
    case "text":
      return entity({ type: "TEXT", insert: at, text: PLACEHOLDER_TEXT, height: textHeight });
    case "line":
      return p1 && !same(p1, at) ? entity({ type: "LINE", start: p1, end: at }) : null;
    case "circle": {
      const radius = p1 ? Math.hypot(at.x - p1.x, at.y - p1.y) : 0;
      return p1 && radius > 0 ? entity({ type: "CIRCLE", center: p1, radius }) : null;
    }
  }
  if (!p1 || !p2 || same(p1, p2)) return null;
  if (state.kind === "aligned") {
    const v = sub(p2, p1);
    const l = Math.hypot(v.x, v.y);
    const n = { x: -v.y / l, y: v.x / l };
    const offset = (at.x - p1.x) * n.x + (at.y - p1.y) * n.y;
    return dimension({
      dimType: 1,
      defPoint: add(p2, mul(n, offset)),
      defPoint2: p1,
      defPoint3: p2,
    });
  }
  // Beyond the points' span sideways: a vertical dimension; otherwise horizontal.
  const mid = mul(add(p1, p2), 0.5);
  const beyondX = Math.abs(at.x - mid.x) - Math.abs(p2.x - p1.x) / 2;
  const beyondY = Math.abs(at.y - mid.y) - Math.abs(p2.y - p1.y) / 2;
  const vertical = beyondX > beyondY;
  return dimension({
    dimType: 0,
    angle: vertical ? 90 : 0,
    defPoint: vertical ? { x: at.x, y: p2.y } : { x: p2.x, y: at.y },
    defPoint2: p1,
    defPoint3: p2,
  });
}

/**
 * A click at `at` (snapped already), on `entity` (the one under the cursor,
 * for the radius and diameter tools). Returns the next state and, once the
 * last click is in, what to add (the tool then starts over).
 */
export function click(
  state: ToolState,
  at: Vec2,
  entity: DxfEntity | null,
  textHeight = 2.5,
): { state: ToolState; add: Addition | null } {
  if (takesPoints(state)) {
    if (state.points.length < CLICKS[state.kind] - 1) {
      const last = state.points.at(-1);
      // The same point twice measures nothing: wait for another.
      if (last && same(last, at)) return { state, add: null };
      return { state: { ...state, points: [...state.points, at] }, add: null };
    }
    const added = preview(state, at, textHeight);
    // The last point on the one before (a line of no length): wait for another.
    if (!added) return { state, add: null };
    return { state: startTool(state.kind), add: added };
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

/**
 * The height new text takes: the most common height of the drawing's text
 * (so it matches what is there), else its $TEXTSIZE, else 2.5.
 */
export function newTextHeight(entities: readonly DxfEntity[], textSize?: number): number {
  const counts = new Map<number, number>();
  for (const e of entities) {
    if ((e.type === "TEXT" || e.type === "MTEXT") && e.height > 0)
      counts.set(e.height, (counts.get(e.height) ?? 0) + 1);
  }
  let best: number | undefined;
  for (const [h, n] of counts) if (best === undefined || n > counts.get(best)!) best = h;
  return best ?? (textSize && textSize > 0 ? textSize : 2.5);
}
