import { describe, expect, it } from "vitest";
import { readFixture } from "../../../tests/helpers/fixtures";
import { applyCommands, EditError, type EditCommand } from "./commands";
import { coincident } from "./dimensionEdits";
import { dimensionText, dimStyleOf, measure } from "./dimensions";
import { parseDxf } from "./document";
import type { DimensionEntity, DxfEntity, LineEntity, Vec2 } from "./model";

const parsed = parseDxf(new Uint8Array(readFixture("generated/dimensions.dxf")));
const doc = parsed.document;
const entities = doc.entities;
const dims = entities.filter((e): e is DimensionEntity => e.type === "DIMENSION");
const lines = entities.filter((e): e is LineEntity => e.type === "LINE");
const find = <T extends DxfEntity>(pred: (e: DxfEntity) => boolean) => entities.find(pred) as T;

/** The dimension measuring the bottom edge (0,0)-(100,0), and the edge itself. */
const bottom = dims[0]!;
const bottomEdge = lines[0]!;
const rightEdge = lines[1]!;
const circle = find<DxfEntity & { type: "CIRCLE" }>((e) => e.type === "CIRCLE");
const radius = dims.find((d) => d.dimType === 4)!;
const diameter = dims.find((d) => d.dimType === 3)!;
const centers = dims.find((d) => d.text === "<> typ.")!;

const run = (...commands: EditCommand[]) => applyCommands(entities, commands, doc);
const dimAfter = (r: ReturnType<typeof run>, d: DimensionEntity) =>
  r.get(d.handle) as DimensionEntity;
const text = (d: DimensionEntity) => dimensionText(d, dimStyleOf(doc, d));
const close = (a: Vec2 | undefined, b: Vec2) => {
  expect(a!.x).toBeCloseTo(b.x, 6);
  expect(a!.y).toBeCloseTo(b.y, 6);
};

describe("dimensions follow the geometry they measure", () => {
  it("moves with a moved edge, and keeps its distance from it", () => {
    const r = run({ kind: "move", handle: bottomEdge.handle, dx: 5, dy: -3 });
    const d = dimAfter(r, bottom);
    close(d.defPoint2, { x: 5, y: -3 });
    close(d.defPoint3, { x: 105, y: -3 });
    close(d.defPoint, { x: 5, y: -18 }); // ezdxf put 10 on the first extension line
    expect(text(d)).toBe("100");
  });

  it("measures again when one end of the edge moves", () => {
    const r = run({
      kind: "setProp",
      handle: bottomEdge.handle,
      prop: "end",
      value: { x: 120, y: 0 },
    });
    const d = dimAfter(r, bottom);
    close(d.defPoint3, { x: 120, y: 0 });
    expect(text(d)).toBe("120");
    // The text stays centered over the dimension line.
    expect(d.textMidpoint!.x).toBeCloseTo(60);
  });

  it("a point shared by two edges follows the one that moved", () => {
    // (100, 0) is the end of the bottom edge and the start of the right one.
    const r = run({
      kind: "setProp",
      handle: rightEdge.handle,
      prop: "start",
      value: { x: 110, y: 0 },
    });
    expect(dimAfter(r, bottom).defPoint3).toEqual({ x: 110, y: 0 });
    // The right edge's own dimension measures 60 still (vertical, x does not count).
    const vertical = dims.find((d) => d.angle === 90)!;
    expect(text(dimAfter(r, vertical))).toBe("60");
  });

  it("an aligned dimension turns with its edge and keeps its offset", () => {
    // ezdxf writes its aligned dimensions as rotated ones (type 0), so add a true one.
    const sloped = lines[2]!; // (100,60) - (40,80)
    const add: EditCommand = {
      kind: "addDimension",
      handle: "n",
      dimension: {
        dimType: 1,
        defPoint: { x: 43.16, y: 89.49 },
        defPoint2: { x: 100, y: 60 },
        defPoint3: { x: 40, y: 80 },
      },
    };
    const offset = (d: DimensionEntity) => {
      const u = { x: d.defPoint3!.x - d.defPoint2!.x, y: d.defPoint3!.y - d.defPoint2!.y };
      const l = Math.hypot(u.x, u.y);
      return ((d.defPoint.x - d.defPoint3!.x) * -u.y + (d.defPoint.y - d.defPoint3!.y) * u.x) / l;
    };
    const before = run(add).get("n") as DimensionEntity;
    const r = run(add, {
      kind: "setProp",
      handle: sloped.handle,
      prop: "end",
      value: { x: 40, y: 100 },
    });
    const d = r.get("n") as DimensionEntity;
    close(d.defPoint3, { x: 40, y: 100 });
    expect(offset(d)).toBeCloseTo(offset(before));
    expect(measure(d)).toBeCloseTo(Math.hypot(60, 40));
    // The rotated one (ezdxf's "aligned") keeps its direction and measures along it.
    const rotated = dimAfter(r, dims[2]!);
    expect(measure(rotated)).toBeCloseTo(
      Math.abs(
        -60 * Math.cos((rotated.angle! * Math.PI) / 180) +
          40 * Math.sin((rotated.angle! * Math.PI) / 180),
      ),
    );
  });

  it("radius and diameter dimensions follow their circle's center and radius", () => {
    const r = run(
      { kind: "move", handle: circle.handle, dx: 10, dy: 0 },
      { kind: "setProp", handle: circle.handle, prop: "radius", value: 20 },
    );
    const d = dimAfter(r, radius);
    close(d.defPoint, { x: 40, y: 30 });
    expect(text(d)).toBe("R20");
    // The other circle's diameter is unchanged; the centers dimension measured 40, now 30.
    expect(r.has(diameter.handle)).toBe(false);
    expect(text(dimAfter(r, centers))).toBe("30 typ.");
  });

  it("stays where it is when the edge is deleted, or when it was moved off its points", () => {
    expect(run({ kind: "delete", handle: bottomEdge.handle }).has(bottom.handle)).toBe(false);
    const r = run(
      { kind: "move", handle: bottom.handle, dx: 0, dy: -5 },
      { kind: "move", handle: bottomEdge.handle, dx: 7, dy: 0 },
    );
    expect(dimAfter(r, bottom).defPoint2).toEqual({ x: 0, y: -5 });
  });

  it("is not changed by the move of an unrelated entity", () => {
    const r = run({ kind: "move", handle: lines[3]!.handle, dx: 1, dy: 1 });
    expect(r.has(bottom.handle)).toBe(false);
  });

  it("is not changed when an arc's ends move but not its center or radius", () => {
    const arc = find<DxfEntity & { type: "ARC" }>((e) => e.type === "ARC");
    const onArc = dims.filter((d) => d.dimType === 4 && coincident(d.defPoint, arc.center));
    expect(onArc).toHaveLength(1);
    const r = run({ kind: "setProp", handle: arc.handle, prop: "startAngle", value: 10 });
    expect(r.has(onArc[0]!.handle)).toBe(false);
  });

  it("needs points to coincide closely, even at survey coordinates", () => {
    const far = 2_000_000;
    const line: DxfEntity = {
      type: "LINE",
      handle: "L",
      line: 1,
      layer: "0",
      start: { x: far, y: 0 },
      end: { x: far + 100, y: 0 },
    };
    const dim = (handle: string, x: number) => ({
      kind: "addDimension" as const,
      handle,
      dimension: {
        dimType: 0,
        angle: 0,
        defPoint: { x: far + 100, y: -10 },
        defPoint2: { x, y: 0 },
        defPoint3: { x: far + 100, y: 0 },
      },
    });
    const r = applyCommands(
      [line],
      [dim("on", far), dim("near", far + 1.2), { kind: "move", handle: "L", dx: 0, dy: 3 }],
      doc,
    );
    expect((r.get("on") as DimensionEntity).defPoint2).toEqual({ x: far, y: 3 });
    expect((r.get("near") as DimensionEntity).defPoint2).toEqual({ x: far + 1.2, y: 0 });
  });
});

describe("dimension commands", () => {
  it("moves the text and marks it as placed by the user", () => {
    const r = run({ kind: "moveDimText", handle: bottom.handle, to: { x: 20, y: -10 } });
    const d = dimAfter(r, bottom);
    expect(d.textMidpoint).toEqual({ x: 20, y: -10 });
    expect(d.flags & 128).toBe(128);
    // Text the user placed moves along when the dimension follows its edge.
    const r2 = run(
      { kind: "moveDimText", handle: bottom.handle, to: { x: 20, y: -10 } },
      { kind: "move", handle: bottomEdge.handle, dx: 0, dy: -4 },
    );
    close(dimAfter(r2, bottom).textMidpoint, { x: 20, y: -14 });
  });

  it("turns a radius dimension to its moved text", () => {
    const r = run({ kind: "moveDimText", handle: radius.handle, to: { x: 30, y: 60 } });
    close(dimAfter(r, radius).defPoint4, { x: 30, y: 42 });
  });

  it("overrides the text, <> standing for the value", () => {
    const r = run({ kind: "setProp", handle: bottom.handle, prop: "text", value: "<> mm" });
    expect(text(dimAfter(r, bottom))).toBe("100 mm");
    expect(() =>
      run({ kind: "setProp", handle: bottom.handle, prop: "text", value: "a\nb" }),
    ).toThrow(EditError);
  });

  it("refuses to change what it cannot lay out again", () => {
    const angular = dims.find((d) => d.dimType === 2)!;
    expect(() => run({ kind: "moveDimText", handle: angular.handle, to: { x: 0, y: 0 } })).toThrow(
      /linear, aligned, radius and diameter/,
    );
    expect(() =>
      run({ kind: "setProp", handle: angular.handle, prop: "text", value: "x" }),
    ).toThrow(EditError);
    expect(() => run({ kind: "move", handle: angular.handle, dx: 1, dy: 0 })).toThrow(EditError);
    // Its layer can change: the block is drawn on the dimension's layer.
    expect(
      run({ kind: "setProp", handle: angular.handle, prop: "layer", value: "0" }).get(
        angular.handle,
      ),
    ).toMatchObject({ layer: "0" });
    expect(() =>
      run({ kind: "moveDimText", handle: bottomEdge.handle, to: { x: 0, y: 0 } }),
    ).toThrow(/not a dimension/);
  });

  it("adds linear and radius dimensions with the drawing's current style and layer", () => {
    const r = run(
      {
        kind: "addDimension",
        handle: "new1",
        dimension: {
          dimType: 0,
          defPoint: { x: 0, y: 70 },
          defPoint2: { x: 0, y: 60 },
          defPoint3: { x: 40, y: 80 },
          angle: 0,
        },
      },
      {
        kind: "addDimension",
        handle: "new2",
        dimension: { dimType: 4, defPoint: { x: 70, y: 30 }, defPoint4: { x: 78, y: 30 } },
      },
    );
    const added = [...r.values()] as DimensionEntity[];
    expect(added.map((d) => d.handle)).toEqual(["new1", "new2"]);
    expect(added[0]).toMatchObject({ style: "ISO25", layer: "0", flags: 32, line: 0 });
    expect(text(added[0]!)).toBe("40");
    expect(added[0]!.textMidpoint!.y).toBeCloseTo(70 + 0.625 + 1.25);
    expect(text(added[1]!)).toBe("R8");
    expect(added[1]!.flags).toBe(36);
  });

  it("takes the Standard style when the drawing's current one is not in its table", () => {
    const r = applyCommands(
      entities,
      [
        {
          kind: "addDimension",
          handle: "n",
          dimension: { dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 1, y: 0 } },
        },
      ],
      { ...doc, dimStyle: "ISO-25" },
    );
    expect((r.get("n") as DimensionEntity).style).toBe("Standard");
  });

  it("an added dimension follows the entities it was placed on", () => {
    const r = run(
      {
        kind: "addDimension",
        handle: "new1",
        dimension: {
          dimType: 1,
          defPoint: { x: 50, y: 5 },
          defPoint2: { x: 0, y: 0 },
          defPoint3: { x: 100, y: 0 },
        },
      },
      { kind: "setProp", handle: bottomEdge.handle, prop: "start", value: { x: 10, y: 0 } },
    );
    expect(text(r.get("new1") as DimensionEntity)).toBe("90");
  });

  it("checks added dimensions", () => {
    const add = (dimension: object, handle = "n") =>
      run({ kind: "addDimension", handle, dimension } as EditCommand);
    expect(() => add({ dimType: 2, defPoint: { x: 0, y: 0 } })).toThrow(/cannot be added/);
    expect(() => add({ dimType: 0, defPoint: { x: 0, y: 0 }, defPoint2: { x: 0, y: 0 } })).toThrow(
      /numbers/,
    );
    expect(() => add({ dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 0, y: 0 } })).toThrow(
      /measures nothing/,
    );
    expect(() =>
      add({ dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 1, y: 0 } }, bottom.handle),
    ).toThrow(/in use/);
    expect(() =>
      add({ dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 1, y: 0 }, layer: "a/b" }),
    ).toThrow(/name/);
    expect(() =>
      add({ dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 1, y: 0 }, style: "Nope" }),
    ).toThrow(/no dimension style Nope/);
    expect(() =>
      add({
        dimType: 0,
        defPoint: { x: 0, y: 0 },
        defPoint2: { x: -1e308, y: 0 },
        defPoint3: { x: 1e308, y: 0 },
      }),
    ).toThrow(/within/);
    // Deleted again: gone.
    expect(
      run(
        {
          kind: "addDimension",
          handle: "n",
          dimension: { dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 1, y: 0 } },
        },
        { kind: "delete", handle: "n" },
      ).get("n"),
    ).toBeNull();
  });
});
