import { describe, expect, it } from "vitest";
import type { DimensionEntity, DxfEntity, MTextEntity, TextEntity } from "./model";
import {
  angleInSweep,
  distanceTo,
  distanceToBox,
  distanceToPolygon,
  keyPoints,
  mtextBox,
  mtextLines,
  outline,
  pick,
  textBox,
} from "./pick";

const base = { handle: "1", line: 1, layer: "0" };
const line: DxfEntity = { ...base, type: "LINE", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } };
const circle: DxfEntity = {
  ...base,
  handle: "2",
  type: "CIRCLE",
  center: { x: 20, y: 0 },
  radius: 5,
};
const arc: DxfEntity = {
  ...base,
  handle: "3",
  type: "ARC",
  center: { x: 0, y: 0 },
  radius: 10,
  startAngle: 0,
  endAngle: 90,
};
const text = (over: Partial<TextEntity>): TextEntity => ({
  ...base,
  type: "TEXT",
  insert: { x: 0, y: 0 },
  height: 2,
  rotation: 0,
  text: "ABCDE",
  style: "STANDARD",
  halign: 0,
  valign: 0,
  widthFactor: 1,
  oblique: 0,
  generation: 0,
  ...over,
});

describe("distanceTo", () => {
  it("measures lines to the segment, not the infinite line", () => {
    expect(distanceTo(line, { x: 5, y: 3 })).toBeCloseTo(3);
    expect(distanceTo(line, { x: 13, y: 4 })).toBeCloseTo(5);
  });

  it("measures circles to the rim", () => {
    expect(distanceTo(circle, { x: 20, y: 0 })).toBeCloseTo(5);
    expect(distanceTo(circle, { x: 26, y: 0 })).toBeCloseTo(1);
  });

  it("measures arcs to the rim inside the sweep and to the ends outside it", () => {
    expect(distanceTo(arc, { x: 7, y: 7 })).toBeCloseTo(10 - Math.hypot(7, 7));
    // At 270 degrees, outside 0..90: nearest end is (10, 0).
    expect(distanceTo(arc, { x: 0, y: -10 })).toBeCloseTo(Math.hypot(10, 10));
  });

  it("handles sweeps through 0 degrees", () => {
    expect(angleInSweep(10, 300, 30)).toBe(true);
    expect(angleInSweep(-50, 300, 30)).toBe(true);
    expect(angleInSweep(100, 300, 30)).toBe(false);
    expect(angleInSweep(123, 45, 45)).toBe(true); // equal angles: full circle
  });
});

describe("text boxes", () => {
  it("left/baseline text starts at the insert point", () => {
    const b = textBox(text({}));
    expect(b).toMatchObject({ origin: { x: 0, y: 0 }, height: 2, rotation: 0 });
    expect(b.width).toBeCloseTo(5 * 2 * 0.6);
    expect(distanceToBox({ x: 1, y: 1 }, b)).toBe(0);
  });

  it("centered text is placed around its alignment point", () => {
    const b = textBox(text({ halign: 1, alignPoint: { x: 100, y: 0 } }));
    expect(b.origin.x).toBeCloseTo(100 - b.width / 2);
    expect(distanceTo(text({ halign: 1, alignPoint: { x: 100, y: 0 } }), { x: 100, y: 1 })).toBe(0);
  });

  it("rotated text is picked along its direction", () => {
    const t = text({ rotation: 90 });
    expect(distanceTo(t, { x: -1, y: 5 })).toBe(0);
    expect(distanceTo(t, { x: 5, y: 1 })).toBeGreaterThan(3);
  });

  it("counts %%c as one character and reads Hebrew by code points", () => {
    expect(textBox(text({ text: "%%c50" })).width).toBeCloseTo(3 * 2 * 0.6);
    expect(textBox(text({ text: "שלום" })).width).toBeCloseTo(4 * 2 * 0.6);
  });

  it("MTEXT drops formatting codes and stacks paragraphs from its attachment point", () => {
    expect(mtextLines("{\\fArial|b1;Bold} \\H2.5;x\\Pline two\\\\")).toEqual([
      "Bold x",
      "line two\\",
    ]);
    const m: MTextEntity = {
      ...base,
      type: "MTEXT",
      insert: { x: 0, y: 10 },
      height: 1,
      width: 0,
      attachment: 1, // top left: the box hangs below the insert point
      rotation: 0,
      text: "abc\\Pdef",
      style: "STANDARD",
    };
    const b = mtextBox(m);
    expect(b.origin.y).toBeCloseTo(10 - b.height);
    expect(b.height).toBeCloseTo(1 + 5 / 3);
  });
});

describe("pick", () => {
  it("returns the nearest entity within the tolerance, or null", () => {
    const all = [line, circle, arc];
    expect(pick(all, { x: 5, y: 0.2 }, 0.5)).toBe(line);
    expect(pick(all, { x: 25.3, y: 0 }, 0.5)).toBe(circle);
    expect(pick(all, { x: 50, y: 50 }, 0.5)).toBeNull();
  });

  it("prefers the one drawn last when two are equally near", () => {
    const a = text({ handle: "a" });
    const b = text({ handle: "b" });
    expect(pick([a, b], { x: 1, y: 1 }, 0.1)?.handle).toBe("b");
  });

  it("does not let a radius dimension hide the circle it measures", () => {
    const rim: DxfEntity = {
      ...base,
      handle: "c",
      type: "CIRCLE",
      center: { x: 0, y: 0 },
      radius: 10,
    };
    const dim: DxfEntity = {
      ...base,
      handle: "d",
      type: "DIMENSION",
      dimType: 4,
      flags: 4,
      style: "Standard",
      defPoint: { x: 0, y: 0 },
      defPoint4: { x: 10, y: 0 },
      textMidpoint: { x: 5, y: 1 },
    };
    const all = [rim, dim]; // the dimension is drawn on top
    expect(pick(all, { x: 0, y: 10.1 }, 0.5)?.handle).toBe("c");
    expect(pick(all, { x: -7.07, y: -7.07 }, 0.5)?.handle).toBe("c");
    expect(pick(all, { x: 4, y: 0.1 }, 0.5)?.handle).toBe("d");
    expect(pick(all, { x: 0, y: 5 }, 0.5)).toBeNull(); // inside the circle, away from both
  });

  it("picks linear dimensions on their dimension line, wherever p10 lies on it", () => {
    const dim = (over: Partial<DimensionEntity>): DimensionEntity => ({
      ...base,
      type: "DIMENSION",
      dimType: 0,
      flags: 32,
      style: "Standard",
      defPoint: { x: -21, y: -30 }, // QCAD puts p10 at the p13 end
      defPoint2: { x: -21, y: 0 },
      defPoint3: { x: 21, y: 0 },
      ...over,
    });
    expect(distanceTo(dim({}), { x: 0, y: -30 })).toBeCloseTo(0);
    expect(distanceTo(dim({}), { x: 21, y: -15 })).toBeCloseTo(0); // extension line
    expect(distanceTo(dim({}), { x: -40, y: -30 })).toBeCloseTo(19); // beyond the line's end
    // Rotated 90 degrees: a vertical dimension line through p10.
    const vertical = dim({
      defPoint: { x: 45, y: 3 },
      defPoint2: { x: 30, y: 3 },
      defPoint3: { x: 30, y: -3 },
      angle: 90,
    });
    expect(distanceTo(vertical, { x: 45, y: 0 })).toBeCloseTo(0);
    // Aligned: the line runs parallel to p13-p14.
    const aligned = dim({
      dimType: 1,
      defPoint: { x: 7, y: 13 },
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 10, y: 10 },
    });
    expect(distanceTo(aligned, { x: 5, y: 11 })).toBeCloseTo(0);
  });

  it("picks mirrored (extrusion 0,0,-1) entities where they are drawn", () => {
    const flip = { x: 0, y: 0, z: -1 };
    const c: DxfEntity = { ...circle, extrusion: flip }; // OCS center (20, 0) is (-20, 0)
    expect(distanceTo(c, { x: -25, y: 0 })).toBeCloseTo(0);
    expect(distanceTo(c, { x: 25, y: 0 })).toBeGreaterThan(5);
    expect(keyPoints(c)).toEqual([{ x: -20, y: 0 }]);
    // OCS arc 0..90 degrees becomes the quarter from 90 to 180 degrees.
    const a: DxfEntity = { ...arc, extrusion: flip };
    expect(distanceTo(a, { x: -7.07, y: 7.07 })).toBeCloseTo(0, 2);
    expect(distanceTo(a, { x: 7.07, y: 7.07 })).toBeGreaterThan(1);
    const t = text({ extrusion: flip });
    expect(distanceTo(t, { x: -1, y: 1 })).toBe(0);
    expect(outline(t)!.every((q) => q.x <= 0)).toBe(true);
  });
});

describe("measured text outlines", () => {
  // A parallelogram, as oblique text is drawn, clockwise as mirrored text is.
  const drawn = [
    { x: 0, y: 0 },
    { x: 1, y: 2 },
    { x: 11, y: 2 },
    { x: 10, y: 0 },
  ];

  it("measures distance to a convex outline in either winding", () => {
    expect(distanceToPolygon({ x: 5, y: 1 }, drawn)).toBe(0);
    expect(distanceToPolygon({ x: 5, y: 1 }, [...drawn].reverse())).toBe(0);
    expect(distanceToPolygon({ x: 5, y: 3 }, drawn)).toBeCloseTo(1);
    expect(distanceToPolygon({ x: 0, y: 1.5 }, drawn)).toBeGreaterThan(0);
    // A collapsed outline (text of height 0) contains nothing.
    const point = Array(4).fill({ x: 1, y: 1 });
    expect(distanceToPolygon({ x: 5, y: 5 }, point)).toBeCloseTo(Math.hypot(4, 4));
  });

  it("picks and outlines text by the outline drawn, when there is one", () => {
    const t = text({ text: "A" }); // estimated box: 1.2 x 2 at the origin
    const measured = (e: DxfEntity) => (e === t ? drawn : null);
    expect(pick([t], { x: 9, y: 1 }, 0.1)).toBeNull();
    expect(pick([t], { x: 9, y: 1 }, 0.1, measured)).toBe(t);
    expect(distanceTo(t, { x: 9, y: 1 }, () => null)).toBeGreaterThan(0);
    expect(outline(t, measured)).toBe(drawn);
    expect(outline(t, () => null)).toEqual(outline(t));
  });
});

describe("backward and upside-down text", () => {
  it("extends the estimated box the other way from the insert point", () => {
    // "ABCDE" at height 2: 6 wide, 2 high.
    expect(textBox(text({ generation: 2 })).origin).toEqual({ x: -6, y: 0 });
    expect(textBox(text({ generation: 4 })).origin).toEqual({ x: 0, y: -2 });
    expect(textBox(text({ generation: 6 })).origin).toEqual({ x: -6, y: -2 });
    expect(pick([text({ generation: 2 })], { x: -3, y: 1 }, 0.1)).not.toBeNull();
  });
});
