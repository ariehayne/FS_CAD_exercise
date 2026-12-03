// Hit testing: which entity is under the cursor. Pure geometry in drawing
// units; the caller turns its pixel tolerance into drawing units for the
// current zoom.
//
// Lines, circles and arcs are exact. Text has no font metrics here: the
// caller may pass the outline the viewer drew it in (see TextOutline);
// otherwise its box is estimated (0.6 x height per character), placed by its
// alignment.
// A dimension is picked by its dimension line and text, not by its whole
// extent, so it does not hide the geometry it measures.

import type { DimensionEntity, DxfEntity, MTextEntity, TextEntity, Vec2 } from "./model";

const DEG = Math.PI / 180;
/** Average character width as a fraction of the text height. */
const CHAR_WIDTH = 0.6;
/** MTEXT line pitch as a fraction of the character height (AutoCAD's default spacing). */
const LINE_PITCH = 5 / 3;

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const len = (v: Vec2) => Math.hypot(v.x, v.y);
const rotate = (v: Vec2, deg: number): Vec2 => {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
};

export function distanceToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const l2 = ab.x * ab.x + ab.y * ab.y;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2));
  return len(sub(p, { x: a.x + t * ab.x, y: a.y + t * ab.y }));
}

/** True when angle `a` lies on the counter-clockwise sweep from `start` to `end` (degrees). */
export function angleInSweep(a: number, start: number, end: number): boolean {
  const norm = (x: number) => ((x % 360) + 360) % 360;
  const sweep = norm(end - start);
  return norm(a - start) <= (sweep === 0 ? 360 : sweep);
}

/** A rotated rectangle: origin corner, size along its own axes, rotation in degrees. */
export interface Box {
  origin: Vec2;
  width: number;
  height: number;
  rotation: number;
}

/** Distance from p to a box; 0 inside. */
export function distanceToBox(p: Vec2, box: Box): number {
  const q = rotate(sub(p, box.origin), -box.rotation);
  const dx = Math.max(0 - q.x, 0, q.x - box.width);
  const dy = Math.max(0 - q.y, 0, q.y - box.height);
  return Math.hypot(dx, dy);
}

/**
 * The outline a TEXT or MTEXT entity was drawn in (corners, in drawing
 * coordinates), or null to use the estimated box. For a DIMENSION: the box of
 * its text, picked as well as its lines.
 */
export type TextOutline = (e: DxfEntity) => Vec2[] | null;

/** Distance from p to a convex polygon given by its corners in either winding; 0 inside. */
export function distanceToPolygon(p: Vec2, corners: readonly Vec2[]): number {
  let sign = 0;
  let inside = true;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross !== 0) {
      if (sign !== 0 && Math.sign(cross) !== sign) inside = false;
      sign = Math.sign(cross);
    }
  }
  // All corners on one line (a text of height 0) contain nothing.
  if (inside && sign !== 0) return 0;
  return Math.min(
    ...corners.map((a, i) => distanceToSegment(p, a, corners[(i + 1) % corners.length]!)),
  );
}

/** The four corners of a box, counter-clockwise from its origin. */
export function boxCorners(box: Box): Vec2[] {
  return [
    { x: 0, y: 0 },
    { x: box.width, y: 0 },
    { x: box.width, y: box.height },
    { x: 0, y: box.height },
  ].map((c) => add(box.origin, rotate(c, box.rotation)));
}

/** Characters a TEXT value shows: %%c, %%d, %%p and %%nnn are one character each. */
function textLength(text: string): number {
  return Array.from(text.replace(/%%(\d{3}|.)/g, "x")).length;
}

export function textBox(e: TextEntity): Box {
  const h = e.height;
  const width = Math.max(
    h * CHAR_WIDTH,
    textLength(e.text) * h * CHAR_WIDTH * (e.widthFactor || 1),
  );
  // Aligned and fit text (3, 5) span from the insert point to the align point.
  if ((e.halign === 3 || e.halign === 5) && e.alignPoint) {
    const d = sub(e.alignPoint, e.insert);
    return { origin: e.insert, width: len(d), height: h, rotation: Math.atan2(d.y, d.x) / DEG };
  }
  const anchor = e.alignPoint && (e.halign !== 0 || e.valign !== 0) ? e.alignPoint : e.insert;
  // Offset of the anchor from the box's bottom-left corner, in text space.
  const ax = e.halign === 1 || e.halign === 4 ? width / 2 : e.halign === 2 ? width : 0;
  const ay =
    e.halign === 4 || e.valign === 2 ? h / 2 : e.valign === 3 ? h : e.valign === 1 ? -h * 0.2 : 0;
  // Backward and upside-down text is mirrored about the anchor: the box
  // extends the other way from it.
  const ox = e.generation & 2 ? ax - width : -ax;
  const oy = e.generation & 4 ? ay - h : -ay;
  const origin = add(anchor, rotate({ x: ox, y: oy }, e.rotation));
  return { origin, width, height: h, rotation: e.rotation };
}

/** MTEXT content without formatting codes, one string per paragraph. */
export function mtextLines(text: string): string[] {
  return text
    .replace(/\\P/g, "\n")
    .replace(/\\[ACFHQTWfhpacq][^;\\]*;/g, "") // \H2.5; \fArial|b1; ...
    .replace(/\\[LlOoKkNX~]/g, "") // on/off switches
    .replace(/\\S([^;]*);/g, (_, s: string) => s.replace(/[#^/]/, " "))
    .replace(/\\([\\{}])/g, "$1")
    .replace(/[{}]/g, "")
    .split("\n");
}

export function mtextBox(e: MTextEntity): Box {
  const h = e.height;
  const lines = mtextLines(e.text);
  const longest = Math.max(1, ...lines.map((l) => Array.from(l).length));
  const width = e.width > 0 ? e.width : longest * h * CHAR_WIDTH;
  const height = h + (lines.length - 1) * h * LINE_PITCH;
  // Attachment 1-9: rows top/middle/bottom, columns left/center/right.
  const col = (e.attachment - 1) % 3;
  const row = Math.floor((e.attachment - 1) / 3);
  const ax = (col * width) / 2;
  const ay = row === 0 ? height : row === 1 ? height / 2 : 0;
  return {
    origin: add(e.insert, rotate({ x: -ax, y: -ay }, e.rotation)),
    width,
    height,
    rotation: e.rotation,
  };
}

/** The dimension's own lines, roughly as drawn: dimension line, extension lines, leader. */
export function dimensionSegments(e: DimensionEntity): [Vec2, Vec2][] {
  const segs: [Vec2, Vec2][] = [];
  const { defPoint: p10, defPoint2: p13, defPoint3: p14, defPoint4: p15, textMidpoint: t } = e;
  if ((e.dimType === 0 || e.dimType === 1) && p13 && p14) {
    // The dimension line passes through p10: along p13-p14 when aligned (1),
    // at the dimension's angle when rotated (0). Extension lines run from
    // the measured points to their projections on it.
    const d = e.dimType === 1 ? sub(p14, p13) : rotate({ x: 1, y: 0 }, e.angle ?? 0);
    const l = len(d) || 1;
    const u = { x: d.x / l, y: d.y / l };
    const onLine = (q: Vec2) => {
      const t = (q.x - p10.x) * u.x + (q.y - p10.y) * u.y;
      return { x: p10.x + t * u.x, y: p10.y + t * u.y };
    };
    const q13 = onLine(p13);
    const q14 = onLine(p14);
    segs.push([q13, q14], [p13, q13], [p14, q14]);
  } else if ((e.dimType === 3 || e.dimType === 4) && p15) {
    segs.push([p10, p15]);
  } else {
    for (const q of [p13, p14, p15, e.defPoint5]) if (q) segs.push([p10, q]);
  }
  if (t) segs.push([t, t]);
  return segs;
}

/**
 * CIRCLE, ARC and TEXT store coordinates in their own system (OCS) when their
 * extrusion is not +Z. The usual case, extrusion (0, 0, -1), is a mirror in
 * X; geometry here is computed in OCS and points are mirrored in and out.
 * Other extrusions tilt the entity out of the plan view and are used as stored.
 */
function mirroredX(e: DxfEntity): boolean {
  const z = e.extrusion;
  return (
    !!z &&
    (e.type === "CIRCLE" || e.type === "ARC" || e.type === "TEXT") &&
    z.z < 0 &&
    Math.abs(z.x) < 1e-9 &&
    Math.abs(z.y) < 1e-9
  );
}
const mirror = (p: Vec2): Vec2 => ({ x: -p.x, y: p.y });

/** Distance from p to the entity, in drawing units (0 inside a text box). */
export function distanceTo(e: DxfEntity, p: Vec2, textOutline?: TextOutline): number {
  const drawn = textOutline?.(e);
  // A dimension's outline is its text's box; its lines count too.
  if (drawn && e.type === "DIMENSION")
    return Math.min(distanceToPolygon(p, drawn), ocsDistance(e, p));
  if (drawn) return distanceToPolygon(p, drawn);
  return ocsDistance(e, mirroredX(e) ? mirror(p) : p);
}

function ocsDistance(e: DxfEntity, p: Vec2): number {
  switch (e.type) {
    case "LINE":
      return distanceToSegment(p, e.start, e.end);
    case "CIRCLE":
      return Math.abs(len(sub(p, e.center)) - e.radius);
    case "ARC": {
      const angle = Math.atan2(p.y - e.center.y, p.x - e.center.x) / DEG;
      if (angleInSweep(angle, e.startAngle, e.endAngle)) {
        return Math.abs(len(sub(p, e.center)) - e.radius);
      }
      const ends = [e.startAngle, e.endAngle].map((a) =>
        add(e.center, rotate({ x: e.radius, y: 0 }, a)),
      );
      return Math.min(...ends.map((q) => len(sub(p, q))));
    }
    case "TEXT":
      return distanceToBox(p, textBox(e));
    case "MTEXT":
      return distanceToBox(p, mtextBox(e));
    case "DIMENSION":
      return Math.min(...dimensionSegments(e).map(([a, b]) => distanceToSegment(p, a, b)));
  }
}

/**
 * The entity nearest to p within `tolerance` drawing units, or null. When
 * several are equally near (e.g. p inside two text boxes), the one drawn last
 * wins, as it is the one on top.
 */
export function pick(
  entities: readonly DxfEntity[],
  p: Vec2,
  tolerance: number,
  textOutline?: TextOutline,
): DxfEntity | null {
  let best: DxfEntity | null = null;
  let bestDistance = tolerance;
  for (const e of entities) {
    const d = distanceTo(e, p, textOutline);
    if (d <= bestDistance) {
      best = e;
      bestDistance = d;
    }
  }
  return best;
}

/** Points to mark on a selected entity: ends, centers, insert points. */
export function keyPoints(e: DxfEntity): Vec2[] {
  const points = ocsKeyPoints(e);
  return mirroredX(e) ? points.map(mirror) : points;
}

function ocsKeyPoints(e: DxfEntity): Vec2[] {
  switch (e.type) {
    case "LINE":
      return [e.start, e.end];
    case "CIRCLE":
      return [e.center];
    case "ARC":
      return [
        e.center,
        ...[e.startAngle, e.endAngle].map((a) => add(e.center, rotate({ x: e.radius, y: 0 }, a))),
      ];
    case "TEXT":
    case "MTEXT":
      return [e.insert];
    case "DIMENSION":
      return e.textMidpoint ? [e.textMidpoint] : [e.defPoint];
  }
}

/** Outline to draw around a selected text: as drawn when known, else estimated. */
export function outline(e: DxfEntity, textOutline?: TextOutline): Vec2[] | null {
  const drawn = textOutline?.(e);
  if (drawn) return drawn;
  if (e.type === "TEXT") {
    const corners = boxCorners(textBox(e));
    return mirroredX(e) ? corners.map(mirror) : corners;
  }
  if (e.type === "MTEXT") return boxCorners(mtextBox(e));
  return null;
}

// Box selection, as in AutoCAD: a window takes the entities wholly inside
// the box, a crossing box also those it touches.

/** An entity's drawn shape: polylines (closed ones for text boxes), in drawing coordinates. */
function shapeOf(e: DxfEntity, segments: number, textOutline?: TextOutline): Vec2[][] {
  const drawn = textOutline?.(e);
  const shapes: Vec2[][] = [];
  if (drawn) shapes.push([...drawn, drawn[0]!]);
  const m = mirroredX(e) ? mirror : (p: Vec2) => p;
  switch (e.type) {
    case "LINE":
      shapes.push([e.start, e.end].map(m));
      break;
    case "CIRCLE":
    case "ARC": {
      const start = e.type === "ARC" ? e.startAngle : 0;
      let sweep = e.type === "ARC" ? (((e.endAngle - start) % 360) + 360) % 360 : 360;
      if (sweep === 0) sweep = 360;
      // The angles where the curve is furthest along an axis, so the extents are exact.
      const angles = [start, start + sweep];
      for (let a = Math.ceil(start / 90) * 90; a < start + sweep; a += 90) angles.push(a);
      const n = Math.max(2, Math.ceil((segments * sweep) / 360));
      for (let i = 1; i < n; i++) angles.push(start + (sweep * i) / n);
      angles.sort((a, b) => a - b);
      shapes.push(angles.map((a) => m(add(e.center, rotate({ x: e.radius, y: 0 }, a)))));
      break;
    }
    case "TEXT":
    case "MTEXT":
      if (!drawn) {
        const corners = outline(e)!;
        shapes.push([...corners, corners[0]!]);
      }
      break;
    case "DIMENSION":
      for (const [a, b] of dimensionSegments(e)) shapes.push([a, b].map(m));
      break;
  }
  return shapes;
}

/** Whether segment ab touches the axis-aligned box lo..hi. */
function segmentTouchesBox(a: Vec2, b: Vec2, lo: Vec2, hi: Vec2): boolean {
  // Liang–Barsky clipping: some part of the segment lies inside.
  let t0 = 0;
  let t1 = 1;
  const d = sub(b, a);
  const edges: [number, number][] = [
    [-d.x, a.x - lo.x],
    [d.x, hi.x - a.x],
    [-d.y, a.y - lo.y],
    [d.y, hi.y - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/** Whether p is inside the closed polygon. */
function insidePolygon(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * The entities a selection box from corner a to corner b takes: with
 * `crossing` false (a window), those wholly inside it; with `crossing`, also
 * those it touches, a text whose box it lies in included.
 */
export function entitiesInBox(
  entities: readonly DxfEntity[],
  a: Vec2,
  b: Vec2,
  crossing: boolean,
  textOutline?: TextOutline,
): DxfEntity[] {
  const lo = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
  const hi = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) };
  const inBox = (p: Vec2) => p.x >= lo.x && p.x <= hi.x && p.y >= lo.y && p.y <= hi.y;
  return entities.filter((e) => {
    // A window needs only the extents (exact); a crossing needs the curve itself, finely.
    const shapes = shapeOf(e, crossing ? 128 : 4, textOutline);
    if (shapes.length === 0) return false;
    if (!crossing) return shapes.every((s) => s.every(inBox));
    return shapes.some((s) => {
      if (s.length === 1) return inBox(s[0]!);
      for (let i = 1; i < s.length; i++)
        if (segmentTouchesBox(s[i - 1]!, s[i]!, lo, hi)) return true;
      // The box inside a text box.
      const closed = s.length > 3 && s[0] === s.at(-1);
      return closed && insidePolygon(lo, s);
    });
  });
}
