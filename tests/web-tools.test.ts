// The tools that add entities and dimensions (apps/web/src/tools.ts): clicks
// in, what to add out.

import { describe, expect, it } from "vitest";
import type { DxfEntity, Vec2 } from "@cad/dxf-core";
import {
  click,
  newTextHeight,
  preview,
  prompt,
  startTool,
  type Addition,
  type ToolState,
} from "../apps/web/src/tools";

const base = { line: 1, layer: "0" };
const circle: DxfEntity = {
  ...base,
  handle: "C",
  type: "CIRCLE",
  center: { x: 0, y: 0 },
  radius: 5,
};

/** Clicks the points in turn, returning the last state and the dimension or entity added. */
function clicks(state: ToolState, points: Vec2[], entity: DxfEntity | null = null) {
  let added: Addition | null = null;
  for (const p of points) ({ state, add: added } = click(state, p, entity, 3));
  return { state, add: dimensionOf(added), entity: entityOf(added) };
}
const dimensionOf = (a: Addition | null) => (a?.kind === "addDimension" ? a.dimension : null);
const entityOf = (a: Addition | null) => (a?.kind === "addEntity" ? a.entity : null);

describe("the linear tool", () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 10, y: 4 };

  it("asks for two points, then the line, and starts over", () => {
    let s = startTool("linear");
    expect(prompt(s)).toMatch(/first point/);
    s = click(s, p1, null).state;
    expect(prompt(s)).toMatch(/second point/);
    expect(preview(s, { x: 3, y: 3 })).toBeNull();
    const r = clicks(s, [p2, { x: 5, y: -6 }]);
    expect(r.add).toMatchObject({ dimType: 0, angle: 0, defPoint2: p1, defPoint3: p2 });
    expect(r.add!.defPoint).toEqual({ x: 10, y: -6 });
    expect(r.state).toEqual(startTool("linear"));
  });

  it("is vertical when the line goes beyond the points sideways", () => {
    const d = dimensionOf(preview({ kind: "linear", points: [p1, p2] }, { x: 16, y: 2 }))!;
    expect(d.angle).toBe(90);
    expect(d.defPoint).toEqual({ x: 16, y: 4 });
  });

  it("ignores the same point clicked twice", () => {
    const r = clicks(startTool("linear"), [p1, p1]);
    expect(r.state).toEqual({ kind: "linear", points: [p1] });
  });
});

describe("the aligned tool", () => {
  it("puts the line parallel to the points, through the cursor's offset", () => {
    const r = clicks(startTool("aligned"), [
      { x: 0, y: 0 },
      { x: 3, y: 4 },
      { x: -4, y: 3 },
    ]);
    expect(r.add).toMatchObject({
      dimType: 1,
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 3, y: 4 },
    });
    expect(r.add!.defPoint.x).toBeCloseTo(-1);
    expect(r.add!.defPoint.y).toBeCloseTo(7);
  });
});

describe("the radius and diameter tools", () => {
  it("wait for a circle, then put the dimension on the cursor's side", () => {
    const s = startTool("radius");
    expect(click(s, { x: 9, y: 9 }, null).state).toEqual(s);
    const picked = click(s, { x: 5, y: 0 }, circle).state;
    expect(prompt(picked)).toMatch(/side/);
    expect(dimensionOf(click(picked, { x: 0, y: 20 }, null).add)).toEqual({
      dimType: 4,
      defPoint: { x: 0, y: 0 },
      defPoint4: { x: 0, y: 5 },
    });
    const dia = click(
      click(startTool("diameter"), { x: 5, y: 0 }, circle).state,
      { x: 20, y: 0 },
      null,
    );
    expect(dimensionOf(dia.add)).toEqual({
      dimType: 3,
      defPoint: { x: -5, y: 0 },
      defPoint4: { x: 5, y: 0 },
    });
  });

  it("do not take a line, or a circle seen from below", () => {
    const line: DxfEntity = {
      ...base,
      handle: "L",
      type: "LINE",
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
    };
    const s = startTool("diameter");
    expect(click(s, { x: 0, y: 0 }, line).state).toEqual(s);
    expect(click(s, { x: 0, y: 0 }, { ...circle, extrusion: { x: 0, y: 0, z: -1 } }).state).toEqual(
      s,
    );
  });
});

describe("the line, circle and text tools", () => {
  it("add a line from two points, and wait when the end is on the start", () => {
    let s = startTool("line");
    expect(prompt(s)).toMatch(/start/);
    s = click(s, { x: 1, y: 1 }, null).state;
    expect(prompt(s)).toMatch(/end/);
    expect(click(s, { x: 1, y: 1 }, null)).toEqual({ state: s, add: null });
    expect(entityOf(preview(s, { x: 4, y: 5 }))).toEqual({
      type: "LINE",
      start: { x: 1, y: 1 },
      end: { x: 4, y: 5 },
    });
    const r = clicks(startTool("line"), [
      { x: 1, y: 1 },
      { x: 4, y: 5 },
    ]);
    expect(r.entity).toMatchObject({ type: "LINE", end: { x: 4, y: 5 } });
    expect(r.state).toEqual(startTool("line"));
  });

  it("add a circle from its center and a point on it", () => {
    const r = clicks(startTool("circle"), [
      { x: 1, y: 1 },
      { x: 4, y: 5 },
    ]);
    expect(r.entity).toEqual({ type: "CIRCLE", center: { x: 1, y: 1 }, radius: 5 });
    expect(clicks(startTool("circle"), [{ x: 1, y: 1 }]).entity).toBeNull();
  });

  it("add text with one click, at the given height, with a placeholder to type over", () => {
    const s = startTool("text");
    expect(prompt(s)).toMatch(/text starts/);
    // Shown at the cursor before the click.
    expect(entityOf(preview(s, { x: 2, y: 3 }, 7))).toMatchObject({ type: "TEXT", height: 7 });
    const r = clicks(s, [{ x: 2, y: 3 }]);
    expect(r.entity).toEqual({ type: "TEXT", insert: { x: 2, y: 3 }, text: "Text", height: 3 });
  });

  it("make new text as high as most of the drawing's text", () => {
    const text = (h: number): DxfEntity => ({
      ...base,
      handle: `T${h}`,
      type: "MTEXT",
      insert: { x: 0, y: 0 },
      height: h,
      width: 0,
      attachment: 1,
      rotation: 0,
      text: "a",
      style: "Standard",
    });
    expect(newTextHeight([text(5), text(3.5), { ...text(3.5), handle: "x" }])).toBe(3.5);
    expect(newTextHeight([circle], 0.2)).toBe(0.2);
    expect(newTextHeight([circle])).toBe(2.5);
  });
});
