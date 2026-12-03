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
    expect(nearestSnap([line, circle], { x: 3.6, y: 0 }, 1)).toBeNull();
    expect(nearestSnap([text], { x: 0, y: 0.2 }, 1)).toBeNull();
  });

  it("finds where lines, circles and arcs cross", () => {
    const l = (handle: string, x1: number, y1: number, x2: number, y2: number): DxfEntity => ({
      ...base,
      handle,
      type: "LINE",
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
    });
    const cross = l("X", 3, -5, 3, 5);
    expect(nearestSnap([line, cross], { x: 3.2, y: 0.3 }, 1)).toEqual({
      point: { x: 3, y: 0 },
      kind: "intersection",
      handle: "L",
    });
    // Line and circle (center 5,1 radius 3): x = 5 ± sqrt(9 - 1).
    const q = nearestSnap([line, circle], { x: 2.3, y: 0.1 }, 1)!;
    expect(q.kind).toBe("intersection");
    expect(q.point.x).toBeCloseTo(5 - Math.sqrt(8));
    expect(q.point.y).toBeCloseTo(0);
    // Two circles.
    const other: DxfEntity = {
      ...base,
      handle: "D",
      type: "CIRCLE",
      center: { x: 9, y: 1 },
      radius: 3,
    };
    const cc = nearestSnap([circle, other], { x: 7, y: 3.1 }, 1)!;
    expect(cc.kind).toBe("intersection");
    expect(cc.point.x).toBeCloseTo(7);
    expect(cc.point.y).toBeCloseTo(1 + Math.sqrt(5));
  });

  it("only where both really pass: within a line's ends and an arc's sweep", () => {
    const short: DxfEntity = {
      ...base,
      handle: "S",
      type: "LINE",
      start: { x: 3, y: 1 },
      end: { x: 3, y: 5 },
    };
    expect(nearestSnap([line, short], { x: 3, y: 0.2 }, 0.5)).toBeNull();
    // The upper half arc does not reach the line at y = 0... the lower one does.
    const upper: DxfEntity = {
      ...base,
      handle: "U",
      type: "ARC",
      center: { x: 5, y: 1 },
      radius: 3,
      startAngle: 0,
      endAngle: 180,
    };
    expect(nearestSnap([line, upper], { x: 5 - Math.sqrt(8), y: 0 }, 0.3)).toBeNull();
    const lower = { ...upper, startAngle: 180, endAngle: 360 };
    expect(nearestSnap([line, lower], { x: 5 - Math.sqrt(8), y: 0 }, 0.3)?.kind).toBe(
      "intersection",
    );
  });

  it("prefers an end to an intersection at the same place", () => {
    const corner: DxfEntity = {
      ...base,
      handle: "K",
      type: "LINE",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 7 },
    };
    expect(nearestSnap([line, corner], { x: 0.1, y: 0.1 }, 1)?.kind).toBe("end");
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
