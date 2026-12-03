// The tools that add dimensions (apps/web/src/dimensionTool.ts): clicks in,
// the dimension to add out.

import { describe, expect, it } from "vitest";
import type { DxfEntity, Vec2 } from "@cad/dxf-core";
import { click, preview, prompt, startTool, type ToolState } from "../apps/web/src/dimensionTool";

const base = { line: 1, layer: "0" };
const circle: DxfEntity = {
  ...base,
  handle: "C",
  type: "CIRCLE",
  center: { x: 0, y: 0 },
  radius: 5,
};

/** Clicks the points in turn, returning the last state and what was added. */
function clicks(state: ToolState, points: Vec2[], entity: DxfEntity | null = null) {
  let add = null;
  for (const p of points) ({ state, add } = click(state, p, entity));
  return { state, add };
}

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
    const d = preview({ kind: "linear", points: [p1, p2] }, { x: 16, y: 2 })!;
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
    expect(click(picked, { x: 0, y: 20 }, null).add).toEqual({
      dimType: 4,
      defPoint: { x: 0, y: 0 },
      defPoint4: { x: 0, y: 5 },
    });
    const dia = click(
      click(startTool("diameter"), { x: 5, y: 0 }, circle).state,
      { x: 20, y: 0 },
      null,
    );
    expect(dia.add).toEqual({ dimType: 3, defPoint: { x: -5, y: 0 }, defPoint4: { x: 5, y: 0 } });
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
