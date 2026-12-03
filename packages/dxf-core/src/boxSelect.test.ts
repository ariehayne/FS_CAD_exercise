import { describe, expect, it } from "vitest";
import type { DxfEntity } from "./model";
import { entitiesInBox } from "./pick";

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
  center: { x: 20, y: 0 },
  radius: 3,
};
// A quarter arc, center (40,0), from (45,0) to (40,5).
const arc: DxfEntity = {
  ...base,
  handle: "A",
  type: "ARC",
  center: { x: 40, y: 0 },
  radius: 5,
  startAngle: 0,
  endAngle: 90,
};
const text: DxfEntity = {
  ...base,
  handle: "T",
  type: "TEXT",
  text: "ABCD",
  insert: { x: 60, y: 0 },
  height: 2,
  rotation: 0,
  style: "Standard",
  halign: 0,
  valign: 0,
  widthFactor: 1,
  oblique: 0,
  generation: 0,
};
const all = [line, circle, arc, text];
const handles = (es: DxfEntity[]) => es.map((e) => e.handle);
const box = (x0: number, y0: number, x1: number, y1: number, crossing: boolean) =>
  handles(entitiesInBox(all, { x: x0, y: y0 }, { x: x1, y: y1 }, crossing));

describe("box selection", () => {
  it("a window takes what is wholly inside, whichever corner comes first", () => {
    expect(box(-1, -1, 11, 1, false)).toEqual(["L"]);
    expect(box(11, 1, -1, -1, false)).toEqual(["L"]);
    expect(box(-1, -4, 30, 4, false)).toEqual(["L", "C"]);
    // The circle reaches y = ±3 exactly: a box to 2.9 does not hold it.
    expect(box(-1, -2.9, 30, 2.9, false)).toEqual(["L"]);
  });

  it("measures arcs by the curve, not the whole circle", () => {
    // The arc spans x 40..45, y 0..5; its circle would reach x 35 and y -5.
    expect(box(39.9, -0.1, 45.1, 5.1, false)).toEqual(["A"]);
    expect(box(39.9, 0.1, 45.1, 5.1, false)).toEqual([]);
  });

  it("a crossing box also takes what it touches", () => {
    expect(box(5, -1, 18, 1, true)).toEqual(["L", "C"]);
    // Inside the circle, touching nothing of it.
    expect(box(19, -1, 21, 1, true)).toEqual([]);
    // Near the arc's missing part.
    expect(box(35, -4, 37, -3, true)).toEqual([]);
    expect(box(42, 3, 50, 10, true)).toEqual(["A"]);
  });

  it("takes text by its box, also a crossing box drawn within it", () => {
    expect(box(59, -1, 70, 3, false)).toEqual(["T"]);
    expect(box(61, 0.5, 61.5, 1, true)).toEqual(["T"]);
    expect(box(61, 0.5, 61.5, 1, false)).toEqual([]);
  });
});
