// A drawing 10,000,000 mm from the origin (fixtures/generated/far_from_origin.dxf),
// zoomed until 1 mm fills the screen. A GPU works in single precision, where
// numbers near 10,000,000 come in steps of 1: drawn as they are, 0.1 mm details
// would collapse and shake. The viewer avoids that by drawing relative to an
// origin inside the drawing (DxfScene), in double precision before anything is
// stored as single; picking, snapping and saving work in double precision.

import { describe, expect, it } from "vitest";
import {
  applyCommands,
  nearestSnap,
  parseDxf,
  pick,
  saveDxf,
  type CircleEntity,
  type LineEntity,
  type Vec2,
} from "@cad/dxf-core";
import DxfParser from "dxf-viewer/src/parser/DxfParser.js";
import { DxfScene } from "dxf-viewer/src/DxfScene.js";
import { readFixture } from "./helpers/fixtures";
import { fontFetchers } from "./helpers/fonts";

const FAR = 10_000_000;
const bytes = new Uint8Array(readFixture("generated/far_from_origin.dxf"));
const doc = parseDxf(bytes).document;
const lines = doc.entities.filter((e): e is LineEntity => e.type === "LINE");
/** The 0.1 mm ticks: the short vertical lines below the 1 mm square. */
const ticks = lines
  .filter((l) => l.start.x === l.end.x && l.start.y === FAR + 7.8)
  .sort((a, b) => a.start.x - b.start.x);

const quiet = async <T>(f: () => Promise<T>) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await f();
  } finally {
    Object.assign(console, { log, warn });
  }
};

describe("a drawing 10,000,000 mm from the origin", () => {
  it("has 0.1 mm details that single precision alone cannot tell apart", () => {
    expect(ticks).toHaveLength(11);
    // Math.fround: the nearest single-precision number, as a GPU would store it.
    const asSingle = new Set(ticks.map((t) => Math.fround(t.start.x)));
    expect(asSingle.size).toBeLessThan(3);
  });

  it("is drawn by the viewer relative to an origin in the drawing, keeping 0.1 mm exact", async () => {
    const dxf = new DxfParser().parseSync(new TextDecoder().decode(bytes));
    const scene = new DxfScene({ sceneOptions: {} });
    await quiet(() => scene.Build(dxf, fontFetchers()));
    const { origin, vertices, transforms, bounds, textBoxes, lineStyles } = scene.scene;
    // The origin is inside the drawing, so what the GPU gets is small.
    expect(origin!.x).toBeGreaterThanOrEqual(bounds!.minX);
    expect(origin!.x).toBeLessThanOrEqual(bounds!.maxX);
    const stored = new Float32Array(vertices);
    let largest = 0;
    for (const v of stored) largest = Math.max(largest, Math.abs(v));
    expect(largest).toBeLessThan(100);
    // Every tick is where it should be, to well under a micrometre, once the origin is added back.
    const xs = new Set<number>();
    for (let i = 0; i < stored.length; i += 2) xs.add(stored[i]! + origin!.x);
    for (const t of ticks) {
      const nearest = Math.min(...[...xs].map((x) => Math.abs(x - t.start.x)));
      expect(nearest).toBeLessThan(1e-5);
    }

    // The pins, one block inserted 44 times, are instances: a transform each, stored
    // row by row as [a, b, x, c, d, y], its position relative to the origin as well.
    // (The block's own geometry is stored relative to its first point, so every
    // transform carries the same shift: pins are compared with the first pin.)
    const t = new Float32Array(transforms);
    expect(t.length / 6).toBe(44);
    const pins: Vec2[] = [];
    for (let i = 0; i < t.length; i += 6) {
      expect(Math.abs(t[i + 2]!)).toBeLessThan(100);
      pins.push({ x: t[i + 2]! + origin!.x, y: t[i + 5]! + origin!.y });
    }
    const first = { x: Math.min(...pins.map((p) => p.x)), y: Math.max(...pins.map((p) => p.y)) };
    const apart = new Set(
      pins.map((p) => `${((p.x - first.x) * 10).toFixed(4)},${((first.y - p.y) * 10).toFixed(4)}`),
    );
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 11; i++) expect(apart).toContain(`${i.toFixed(4)},${row.toFixed(4)}`);

    // Text is laid out with the app's fonts; its boxes (kept for picking) are in
    // drawing coordinates: the 0.25 mm "1 mm" starts at x 30, its baseline at y 9.2.
    const small = textBoxes.find((b) => Math.abs(b[1]! - (FAR + 30)) < 0.05);
    expect(small).toBeDefined();
    const ys = [small![2]!, small![4]!, small![6]!, small![8]!];
    expect(Math.min(...ys)).toBeCloseTo(FAR + 9.2, 2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.25, 2);
    // The dashed line has its pattern; dashes are measured along each line from its
    // start, so they do not depend on where the line is.
    expect(lineStyles.some((s) => s.pattern.length > 0)).toBe(true);
  });

  it("picks, snaps, and saves at 0.1 mm", () => {
    // A tolerance of 0.01 mm: what 2 pixels are with 1 mm across 200 pixels.
    const tick = ticks[3]!;
    expect(pick(doc.entities, { x: tick.start.x + 0.005, y: FAR + 7.7 }, 0.01)?.handle).toBe(
      tick.handle,
    );
    const snap = nearestSnap(doc.entities, { x: tick.start.x + 0.004, y: FAR + 7.803 }, 0.01);
    expect(snap?.point).toEqual({ x: tick.start.x, y: FAR + 7.8 });

    const circle = doc.entities.find(
      (e): e is CircleEntity => e.type === "CIRCLE" && e.radius === 0.25,
    )!;
    const cmd = { kind: "move", handle: circle.handle, dx: -0.5, dy: 0.5 } as const;
    const moved = applyCommands(doc.entities, [cmd]).get(circle.handle) as CircleEntity;
    expect(moved.center).toEqual({ x: FAR + 30, y: FAR + 9 });
    const saved = parseDxf(saveDxf(bytes, [cmd])).document.entities.find(
      (e) => e.handle === circle.handle,
    ) as CircleEntity;
    expect(saved.center).toEqual({ x: FAR + 30, y: FAR + 9 });
  });
});
