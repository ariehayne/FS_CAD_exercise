// Dimensions: their style, what they measure, their text, and how they are
// drawn. A DIMENSION's picture is stored in an anonymous block (*D1, ...)
// that the program which wrote the file drew. Once a dimension changes, that
// block is stale; this module lays it out again (lines, arrowheads, text),
// and the same layout is drawn in the browser and written to the saved file,
// so what is shown is what is saved.
//
// Laid out here: linear (rotated), aligned, radius and diameter. Angular and
// ordinate dimensions are measured and shown from their own block, but not
// rebuilt, so they cannot be edited beyond their layer.

import type { DimensionEntity, Vec2 } from "./model";

/** The DIMSTYLE variables this tool uses. Lengths are before DIMSCALE. */
export interface DimStyle {
  name: string;
  /** DIMSCALE: multiplies every size below (0 is treated as 1). */
  scale: number;
  /** DIMASZ: arrowhead length. */
  asz: number;
  /** DIMEXO: gap between the measured point and its extension line. */
  exo: number;
  /** DIMEXE: how far the extension line goes past the dimension line. */
  exe: number;
  /** DIMTXT: text height. */
  txt: number;
  /** DIMGAP: space around the text. */
  gap: number;
  /** DIMTAD: 0 text centered on the dimension line, 1 and up above it. */
  tad: number;
  /** DIMTIH: text between the extension lines is horizontal (else along the line). */
  tih: boolean;
  /** DIMTOH: text outside (radius, diameter) is horizontal. */
  toh: boolean;
  /** DIMDEC / DIMADEC: decimal places of lengths / angles. */
  dec: number;
  adec: number;
  /** DIMZIN: bit 4 drops leading zeros, bit 8 trailing zeros. */
  zin: number;
  /** DIMAZIN: bit 1 drops leading zeros, bit 2 trailing zeros (angles). */
  azin: number;
  /** DIMLFAC: lengths are multiplied by this. */
  lfac: number;
  /** DIMDSEP: decimal separator. */
  dsep: string;
  /** DIMPOST: text around the value, "<>" standing for it; otherwise a suffix. */
  post: string;
  /** DIMCLRD, DIMCLRE, DIMCLRT: color of lines, extension lines, text; 0 ByBlock, 256 ByLayer. */
  clrd: number;
  clre: number;
  clrt: number;
  /** DIMTXSTY: the text style's name, when the file names one. */
  textStyle?: string;
}

/** AutoCAD's defaults (the imperial STANDARD style), for variables a file does not set. */
export const DIMSTYLE_DEFAULTS: Omit<DimStyle, "name"> = {
  scale: 1,
  asz: 0.18,
  exo: 0.0625,
  exe: 0.18,
  txt: 0.18,
  gap: 0.09,
  tad: 0,
  tih: true,
  toh: true,
  dec: 4,
  adec: 0,
  zin: 0,
  azin: 0,
  lfac: 1,
  dsep: ".",
  post: "",
  clrd: 0,
  clre: 0,
  clrt: 0,
};

type StyleKey = Exclude<keyof DimStyle, "name" | "textStyle">;

/** DIMSTYLE group code -> variable. The same codes name the variables in a dimension's overrides. */
export const DIMSTYLE_CODES: Record<number, StyleKey> = {
  40: "scale",
  41: "asz",
  42: "exo",
  44: "exe",
  140: "txt",
  147: "gap",
  77: "tad",
  73: "tih",
  74: "toh",
  271: "dec",
  179: "adec",
  78: "zin",
  79: "azin",
  144: "lfac",
  278: "dsep",
  3: "post",
  176: "clrd",
  177: "clre",
  178: "clrt",
};

/** Header variable for each style variable: $DIMSCALE, $DIMASZ, ... */
export const DIMSTYLE_HEADER: Record<StyleKey, string> = {
  scale: "$DIMSCALE",
  asz: "$DIMASZ",
  exo: "$DIMEXO",
  exe: "$DIMEXE",
  txt: "$DIMTXT",
  gap: "$DIMGAP",
  tad: "$DIMTAD",
  tih: "$DIMTIH",
  toh: "$DIMTOH",
  dec: "$DIMDEC",
  adec: "$DIMADEC",
  zin: "$DIMZIN",
  azin: "$DIMAZIN",
  lfac: "$DIMLFAC",
  dsep: "$DIMDSEP",
  post: "$DIMPOST",
  clrd: "$DIMCLRD",
  clre: "$DIMCLRE",
  clrt: "$DIMCLRT",
};

/**
 * Sets a style variable from its raw DXF value. Returns false for a value
 * that does not parse, which is then ignored.
 */
export function setStyleValue(style: Omit<DimStyle, "name">, key: StyleKey, raw: string): boolean {
  const s = style as unknown as Record<string, unknown>;
  if (key === "post") {
    s[key] = raw;
    return true;
  }
  const n = Number(raw.trim());
  if (raw.trim() === "" || !Number.isFinite(n)) return false;
  if (key === "dsep") s[key] = n === 0 ? "." : String.fromCharCode(n);
  else if (key === "tih" || key === "toh") s[key] = n !== 0;
  else s[key] = n;
  return true;
}

/** What `dimStyleOf` needs from the document. */
export interface DimContext {
  dimStyles: readonly DimStyle[];
}

/** The style a dimension is drawn with: its DIMSTYLE, then its own overrides. */
export function dimStyleOf(doc: DimContext | undefined, d: DimensionEntity): DimStyle {
  const name = d.style.toLowerCase();
  const base = doc?.dimStyles.find((s) => s.name.toLowerCase() === name) ??
    doc?.dimStyles.find((s) => s.name.toLowerCase() === "standard") ?? {
      ...DIMSTYLE_DEFAULTS,
      name: d.style,
    };
  if (!d.overrides) return base;
  const style = { ...base };
  for (const [code, raw] of Object.entries(d.overrides)) {
    const key = DIMSTYLE_CODES[Number(code)];
    if (key) setStyleValue(style, key, raw);
  }
  return style;
}

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const len = (a: Vec2) => Math.hypot(a.x, a.y);
const perp = (a: Vec2): Vec2 => ({ x: -a.y, y: a.x });
const unit = (a: Vec2, fallback: Vec2 = { x: 1, y: 0 }): Vec2 => {
  const l = len(a);
  return l > 0 ? mul(a, 1 / l) : fallback;
};
const fromDegrees = (deg: number): Vec2 => ({
  x: Math.cos((deg * Math.PI) / 180),
  y: Math.sin((deg * Math.PI) / 180),
});
const DEG = 180 / Math.PI;

/** The types this module lays out (and so can rebuild after an edit). */
export const LAID_OUT_TYPES: readonly number[] = [0, 1, 3, 4];

export const isLaidOut = (d: DimensionEntity) => LAID_OUT_TYPES.includes(d.dimType);

/** Angle between two lines' directions, in degrees, choosing the sector that contains `at`. */
function sectorAngle(vertex: Vec2, a: Vec2, b: Vec2, at: Vec2 | undefined): number {
  const ua = sub(a, vertex);
  const ub = sub(b, vertex);
  let angle = Math.atan2(ua.x * ub.y - ua.y * ub.x, dot(ua, ub)); // signed, a -> b
  if (angle < 0) angle += 2 * Math.PI;
  // `at` outside the counter-clockwise sweep a -> b: the dimension shows the other side.
  if (at) {
    const ut = sub(at, vertex);
    let t = Math.atan2(ua.x * ut.y - ua.y * ut.x, dot(ua, ut));
    if (t < 0) t += 2 * Math.PI;
    if (t > angle) angle = 2 * Math.PI - angle;
  }
  return angle * DEG;
}

/** Intersection of the lines a1-a2 and b1-b2, or null when parallel. */
function intersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null {
  const da = sub(a2, a1);
  const db = sub(b2, b1);
  const den = da.x * db.y - da.y * db.x;
  if (Math.abs(den) < 1e-12 * (len(da) * len(db) || 1)) return null;
  const t = ((b1.x - a1.x) * db.y - (b1.y - a1.y) * db.x) / den;
  return add(a1, mul(da, t));
}

/**
 * What the dimension measures, from its definition points: a length in
 * drawing units (times DIMLFAC), or an angle in degrees. Null when its
 * points are missing or it is an ordinate dimension without them.
 */
export function measure(d: DimensionEntity, style?: DimStyle): number | null {
  const lfac = style?.lfac ?? 1;
  switch (d.dimType) {
    case 0:
    case 1: {
      if (!d.defPoint2 || !d.defPoint3) return null;
      const v = sub(d.defPoint3, d.defPoint2);
      const l = d.dimType === 1 ? len(v) : Math.abs(dot(v, fromDegrees(d.angle ?? 0)));
      return l * lfac;
    }
    case 3:
    case 4:
      return d.defPoint4 ? len(sub(d.defPoint4, d.defPoint)) * lfac : null;
    case 2: {
      // Two lines, 13-14 and 15-10; the dimension arc passes through 16. Two
      // lines make four sectors (two pairs of opposite ones); 16 picks one.
      if (!d.defPoint2 || !d.defPoint3 || !d.defPoint4) return null;
      const vertex = intersect(d.defPoint2, d.defPoint3, d.defPoint4, d.defPoint);
      if (!vertex) return null;
      const u1 = unit(sub(d.defPoint3, d.defPoint2));
      const u2 = unit(sub(d.defPoint, d.defPoint4));
      const between = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2)))) * DEG;
      if (!d.defPoint5) return between;
      // The arc point as a*u1 + b*u2: the sector between the rays +-u1, +-u2
      // whose signs are those of a and b.
      const v = sub(d.defPoint5, vertex);
      const det = u1.x * u2.y - u1.y * u2.x;
      const a = (v.x * u2.y - v.y * u2.x) / det;
      const b = (u1.x * v.y - u1.y * v.x) / det;
      return Math.sign(a) === Math.sign(b) ? between : 180 - between;
    }
    case 5:
      // Vertex 15, the two points 13 and 14; the dimension arc passes through 10.
      if (!d.defPoint2 || !d.defPoint3 || !d.defPoint4) return null;
      return sectorAngle(d.defPoint4, d.defPoint2, d.defPoint3, d.defPoint);
    case 6: {
      // 10: the UCS origin; 13: the feature. Flag 64: X-type (measures X).
      if (!d.defPoint2) return null;
      const v = sub(d.defPoint2, d.defPoint);
      return Math.abs((d.flags & 64) !== 0 ? v.x : v.y) * lfac;
    }
    default:
      return null;
  }
}

/** A number with `decimals` places, the style's separator and zero suppression. */
function formatValue(
  value: number,
  decimals: number,
  dsep: string,
  dropLeading: boolean,
  dropTrailing: boolean,
): string {
  const places = Math.max(0, Math.min(8, Math.round(decimals)));
  let s = value.toFixed(places);
  if (/^-?0(\.0*)?$/.test(s)) s = s.replace("-", ""); // no "-0.00"
  if (dropTrailing && s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  if (dropLeading) s = s.replace(/^(-?)0\./, "$1.");
  return s.replace(".", dsep);
}

const isAngular = (d: DimensionEntity) => d.dimType === 2 || d.dimType === 5;

/** The measured value as the dimension writes it: "100", "R12", "%%c16", "45°". */
export function measuredText(d: DimensionEntity, style: DimStyle): string | null {
  const value = measure(d, style);
  if (value === null) return null;
  let s: string;
  if (isAngular(d)) {
    s = formatValue(value, style.adec, style.dsep, (style.azin & 1) !== 0, (style.azin & 2) !== 0);
    s += "%%d";
  } else {
    s = formatValue(value, style.dec, style.dsep, (style.zin & 4) !== 0, (style.zin & 8) !== 0);
    if (d.dimType === 4) s = "R" + s;
    if (d.dimType === 3) s = "%%c" + s;
  }
  if (style.post) s = style.post.includes("<>") ? style.post.replace("<>", s) : s + style.post;
  return s;
}

/**
 * The dimension's text in DXF form (may hold %%c, %%d and MTEXT codes): the
 * override with "<>" replaced by the measured value, or that value alone.
 * Empty when the override is " " (AutoCAD: no text).
 */
export function dimensionText(d: DimensionEntity, style: DimStyle): string {
  const measured = measuredText(d, style) ?? "";
  const override = d.text ?? "";
  if (override === "" || override === "<>") return measured;
  if (override === " ") return "";
  return override.replaceAll("<>", measured);
}

/** DXF text as it reads: %%c, %%d, %%p and the MTEXT codes a dimension text may hold resolved. */
export function plainText(s: string): string {
  return s
    .replace(/%%([cdp%])/gi, (_, c: string) =>
      c === "%" ? "%" : ({ c: "Ø", d: "°", p: "±" } as Record<string, string>)[c.toLowerCase()]!,
    )
    .replace(/\\P/g, " ")
    .replace(/\\~/g, " ")
    .replace(/\\[ACFHQTWfcp][^;\\]*;/g, "")
    .replace(/\\[LlOoKkS]/g, "")
    .replace(/[{}]/g, "");
}

/** Width of a line of text, estimated: fonts differ, so the layout only needs it roughly. */
export function textWidth(s: string, height: number): number {
  return Array.from(plainText(s)).length * 0.6 * height;
}

export interface DimText {
  /** Middle of the text. */
  at: Vec2;
  /** Degrees. */
  rotation: number;
  height: number;
  /** DXF form, see dimensionText. */
  content: string;
  /** Estimated. */
  width: number;
}

export interface DimLayout {
  /** Dimension lines and leaders (DIMCLRD). */
  lines: [Vec2, Vec2][];
  /** Extension lines (DIMCLRE). */
  extensions: [Vec2, Vec2][];
  /** Filled arrowheads, tip first (DIMCLRD). */
  arrows: [Vec2, Vec2, Vec2][];
  /** Null when the text is suppressed. */
  text: DimText | null;
}

/** Reading direction for text along `dir`: never upside down. */
function readable(dir: Vec2): Vec2 {
  return dir.x < -1e-9 || (Math.abs(dir.x) <= 1e-9 && dir.y < 0) ? mul(dir, -1) : dir;
}

/** Arrowhead with its tip at `tip`, its body toward `toward` (a unit vector). */
function arrow(tip: Vec2, toward: Vec2, size: number): [Vec2, Vec2, Vec2] {
  const base = add(tip, mul(toward, size));
  const side = mul(perp(toward), size / 6);
  return [tip, add(base, side), sub(base, side)];
}

/**
 * The part of the line a + dir*t that runs through the text box grown by
 * `margin`, as a t range, or null when it misses.
 */
function throughText(a: Vec2, dir: Vec2, text: DimText, margin: number): [number, number] | null {
  const along = fromDegrees(text.rotation);
  const up = perp(along);
  let lo = -Infinity;
  let hi = Infinity;
  for (const [axis, half] of [
    [along, text.width / 2 + margin],
    [up, text.height / 2 + margin],
  ] as const) {
    const o = dot(sub(a, text.at), axis);
    const k = dot(dir, axis);
    if (Math.abs(k) < 1e-12) {
      if (Math.abs(o) > half) return null;
      continue;
    }
    const t1 = (-half - o) / k;
    const t2 = (half - o) / k;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  return lo < hi ? [lo, hi] : null;
}

/** Segment a -> b (as t in [0, 1]) without the part that runs through the text. */
function aroundText(a: Vec2, b: Vec2, text: DimText | null, margin: number): [Vec2, Vec2][] {
  const l = len(sub(b, a));
  if (!text || l === 0) return [[a, b]];
  const dir = mul(sub(b, a), 1 / l);
  const cut = throughText(a, dir, text, margin);
  if (!cut || cut[1] <= 0 || cut[0] >= l) return [[a, b]];
  const out: [Vec2, Vec2][] = [];
  if (cut[0] > 0) out.push([a, add(a, mul(dir, cut[0]))]);
  if (cut[1] < l) out.push([add(a, mul(dir, cut[1])), b]);
  return out;
}

/** Where the line a + dir*t must reach to run under (or up to) the text: its t range. */
function underText(a: Vec2, dir: Vec2, text: DimText): [number, number] {
  const along = fromDegrees(text.rotation);
  const half =
    Math.abs(dot(along, dir)) * (text.width / 2) +
    Math.abs(dot(perp(along), dir)) * (text.height / 2);
  const t = dot(sub(text.at, a), dir);
  return [t - half, t + half];
}

/** Whether the text's middle is on the line a + dir*t (within half its height). */
function onLineOf(a: Vec2, dir: Vec2, text: DimText): boolean {
  return Math.abs(dot(sub(text.at, a), perp(dir))) < text.height / 2;
}

interface Frame {
  /** Text direction and its rotation in degrees. */
  dir: Vec2;
  rotation: number;
  /** Whether the text sits on the line (a gap is cut for it) rather than above it. */
  onLine: boolean;
}

/** How the text runs along a dimension line in direction `lineDir`. */
function textFrame(style: DimStyle, lineDir: Vec2, horizontal: boolean): Frame {
  const dir = horizontal ? { x: 1, y: 0 } : readable(lineDir);
  const rotation = Math.atan2(dir.y, dir.x) * DEG;
  // Horizontal text on a sloped line cannot sit above it; AutoCAD centers it.
  const sloped = Math.abs(dir.x * lineDir.y - dir.y * lineDir.x) > 1e-9;
  return { dir, rotation, onLine: style.tad === 0 || sloped };
}

/** The text where it goes by default: middle of `mid`, or above the line through it. */
function defaultTextAt(style: DimStyle, frame: Frame, mid: Vec2, height: number): Vec2 {
  if (frame.onLine) return mid;
  return add(mid, mul(perp(frame.dir), style.gap * scaleOf(style) + height / 2));
}

const scaleOf = (style: DimStyle) => (style.scale > 0 ? style.scale : 1);

interface Parts {
  frame: Frame;
  /** Default text middle. */
  at: Vec2;
}

/** The text's default place, per type. */
function defaults(d: DimensionEntity, style: DimStyle, content: string): Parts | null {
  const s = scaleOf(style);
  const h = style.txt * s;
  const w = textWidth(content, h);
  switch (d.dimType) {
    case 0:
    case 1: {
      const g = linearGeometry(d);
      if (!g) return null;
      const frame = textFrame(style, g.dir, style.tih);
      return { frame, at: defaultTextAt(style, frame, mul(add(g.d1, g.d2), 0.5), h) };
    }
    case 4: {
      if (!d.defPoint4) return null;
      const u = unit(sub(d.defPoint4, d.defPoint));
      const frame = textFrame(style, u, style.toh);
      // Outside the circle, past the arrowhead.
      const half =
        Math.abs(dot(frame.dir, u)) * (w / 2) + Math.abs(dot(perp(frame.dir), u)) * (h / 2);
      const mid = add(d.defPoint4, mul(u, style.asz * s + style.gap * s + half));
      return { frame, at: defaultTextAt(style, frame, mid, h) };
    }
    case 3: {
      if (!d.defPoint4) return null;
      const u = unit(sub(d.defPoint4, d.defPoint));
      const frame = textFrame(style, u, style.tih);
      const center = mul(add(d.defPoint4, d.defPoint), 0.5);
      return { frame, at: defaultTextAt(style, frame, center, h) };
    }
    default:
      return null;
  }
}

function linearGeometry(d: DimensionEntity) {
  if (!d.defPoint2 || !d.defPoint3) return null;
  const p1 = d.defPoint2;
  const p2 = d.defPoint3;
  const dir = d.dimType === 1 ? unit(sub(p2, p1)) : fromDegrees(d.angle ?? 0);
  const base = d.defPoint;
  const d1 = add(base, mul(dir, dot(sub(p1, base), dir)));
  const d2 = add(base, mul(dir, dot(sub(p2, base), dir)));
  return { p1, p2, dir, d1, d2 };
}

/** Where the text goes when nothing has moved it (code 11 for a dimension laid out afresh). */
export function defaultTextMidpoint(d: DimensionEntity, style: DimStyle): Vec2 | null {
  return defaults(d, style, dimensionText(d, style))?.at ?? null;
}

/**
 * Lays out a linear, aligned, radius or diameter dimension; null for other
 * types or missing points. The text is at code 11 (the middle of the text)
 * when the dimension has it, else where it goes by default.
 */
export function dimensionLayout(d: DimensionEntity, style: DimStyle): DimLayout | null {
  const content = dimensionText(d, style);
  const parts = defaults(d, style, content);
  if (!parts) return null;
  const s = scaleOf(style);
  const asz = style.asz * s;
  const gap = style.gap * s;
  const h = style.txt * s;
  const text: DimText | null =
    content === ""
      ? null
      : {
          at: d.textMidpoint ?? parts.at,
          rotation: parts.frame.rotation,
          height: h,
          content,
          width: textWidth(content, h),
        };
  const layout: DimLayout = { lines: [], extensions: [], arrows: [], text };
  const cut = (a: Vec2, b: Vec2) =>
    parts.frame.onLine ? aroundText(a, b, text, gap) : [[a, b] as [Vec2, Vec2]];

  if (d.dimType === 0 || d.dimType === 1) {
    const { p1, p2, d1, d2, dir } = linearGeometry(d)!;
    for (const [p, q] of [
      [p1, d1],
      [p2, d2],
    ] as const) {
      const v = sub(q, p);
      if (len(v) === 0) continue;
      const u = unit(v);
      layout.extensions.push([add(p, mul(u, style.exo * s)), add(q, mul(u, style.exe * s))]);
    }
    const length = len(sub(d2, d1));
    const along = length > 0 ? unit(sub(d2, d1)) : dir;
    // Arrowheads point outward from inside, or inward from outside when they do not fit.
    const inside = length >= 2 * asz;
    layout.arrows.push(arrow(d1, inside ? along : mul(along, -1), asz));
    layout.arrows.push(arrow(d2, inside ? mul(along, -1) : along, asz));
    let from = 0;
    let to = length;
    if (!inside) {
      from -= 2 * asz;
      to += 2 * asz;
    }
    // Text moved past an end: the line runs on to it.
    if (text) {
      const [lo, hi] = underText(d1, along, text);
      if (lo < from) from = parts.frame.onLine ? Math.min(from, lo - gap) : lo;
      if (hi > to) to = parts.frame.onLine ? Math.max(to, hi + gap) : hi;
    }
    layout.lines.push(...cut(add(d1, mul(along, from)), add(d1, mul(along, to))));
    return layout;
  }

  const p = d.defPoint4!;
  if (d.dimType === 4) {
    const c = d.defPoint;
    const u = unit(sub(p, c));
    layout.arrows.push(arrow(p, mul(u, -1), asz));
    let to = len(sub(p, c));
    if (text) {
      const [lo, hi] = underText(c, u, text);
      // Text on the line (put there by the user) ends it; text above it has it run under.
      to = Math.max(to, onLineOf(c, u, text) ? lo - gap : hi);
    }
    layout.lines.push(...cut(c, add(c, mul(u, to))));
    return layout;
  }

  // Diameter: 10 and 15 are opposite points of the circle.
  const q = d.defPoint;
  const u = unit(sub(p, q));
  layout.arrows.push(arrow(p, mul(u, -1), asz), arrow(q, u, asz));
  let from = 0;
  let to = len(sub(p, q));
  if (text) {
    const [lo, hi] = underText(q, u, text);
    const on = onLineOf(q, u, text);
    // Outside the circle: the line runs to the text (up to it when the text is on it).
    if (hi > to) to = Math.max(to, on ? lo - gap : hi);
    if (lo < from) from = Math.min(from, on ? hi + gap : lo);
  }
  layout.lines.push(...cut(add(q, mul(u, from)), add(q, mul(u, to))));
  return layout;
}

/** The corners of the text's box. */
export function textCorners(t: DimText): Vec2[] {
  const along = mul(fromDegrees(t.rotation), t.width / 2);
  const up = mul(perp(fromDegrees(t.rotation)), t.height / 2);
  return [
    sub(sub(t.at, along), up),
    sub(add(t.at, along), up),
    add(add(t.at, along), up),
    add(sub(t.at, along), up),
  ];
}
