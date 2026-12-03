import { describe, expect, it } from "vitest";
import { applyCommands } from "./commands";
import type { DimensionEntity, DxfEntity } from "./model";
import { nearestSnap } from "./snap";

const base = { line: 1, layer: "0" };
const line: DxfEntity = {
  ...base,
  handle: "L",
  type: "LINE",
  start: { x: 0, y: 0 },
  end: { x: 10, y: 0 },
};
const circle: DxfEntity = {
  ...base,
  handle: "C",
  type: "CIRCLE",
  center: { x: 5, y: 1 },
  radius: 3,
};
const text: DxfEntity = {
  ...base,
  handle: "T",
  type: "TEXT",
  text: "x",
  insert: { x: 0, y: 0.2 },
  height: 1,
  rotation: 0,
  style: "Standard",
  halign: 0,
  valign: 0,
  widthFactor: 1,
  oblique: 0,
  generation: 0,
};

describe("snapping", () => {
  it("finds the nearest end, middle or center within the tolerance", () => {
    expect(nearestSnap([line, circle], { x: 0.3, y: 0.1 }, 1)).toEqual({
      point: { x: 0, y: 0 },
      kind: "end",
      handle: "L",
    });
    expect(nearestSnap([line, circle], { x: 5.2, y: -0.2 }, 1)).toMatchObject({
      point: { x: 5, y: 0 },
      kind: "mid",
    });
    expect(nearestSnap([line, circle], { x: 5.1, y: 1.4 }, 1)).toMatchObject({
      point: { x: 5, y: 1 },
      kind: "center",
      handle: "C",
    });
  });

  it("finds nothing beyond the tolerance, or on entities without such points", () => {
    expect(nearestSnap([line, circle], { x: 2.5, y: 0 }, 1)).toBeNull();
    expect(nearestSnap([text], { x: 0, y: 0.2 }, 1)).toBeNull();
  });

  it("gives points a dimension placed on them follows", () => {
    const a = nearestSnap([line], { x: 0.1, y: 0 }, 1)!.point;
    const b = nearestSnap([line], { x: 5, y: 0.1 }, 1)!.point;
    const r = applyCommands(
      [line],
      [
        {
          kind: "addDimension",
          handle: "D",
          dimension: {
            dimType: 0,
            angle: 0,
            defPoint: { x: 5, y: -4 },
            defPoint2: a,
            defPoint3: b,
          },
        },
        { kind: "move", handle: "L", dx: 2, dy: 1 },
      ],
    );
    const d = r.get("D") as DimensionEntity;
    expect(d.defPoint2).toEqual({ x: 2, y: 1 });
    expect(d.defPoint3).toEqual({ x: 7, y: 1 });
  });
});
