import { describe, expect, it } from "vitest";
import type { DxfEntity } from "./model";
import { pick } from "./pick";
import { nearestSnap } from "./snap";
import { entityIndex } from "./spatial";

/** A small deterministic random generator, so failures repeat. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

function drawing(n: number, rnd: () => number): DxfEntity[] {
  const out: DxfEntity[] = [];
  for (let i = 0; i < n; i++) {
    const base = { handle: `E${i}`, line: i + 1, layer: "0" };
    const x = rnd() * 1000;
    const y = rnd() * 1000;
    const k = rnd();
    if (k < 0.6) {
      // Mostly short lines, a few spanning the drawing.
      const l = rnd() < 0.02 ? 900 : rnd() * 20;
      const a = rnd() * 2 * Math.PI;
      out.push({
        ...base,
        type: "LINE",
        start: { x, y },
        end: { x: x + l * Math.cos(a), y: y + l * Math.sin(a) },
      });
    } else if (k < 0.8) {
      out.push({ ...base, type: "CIRCLE", center: { x, y }, radius: rnd() * 15 });
    } else if (k < 0.95) {
      out.push({
        ...base,
        type: "ARC",
        center: { x, y },
        radius: rnd() * 15,
        startAngle: rnd() * 360,
        endAngle: rnd() * 360,
      });
    } else {
      out.push({
        ...base,
        type: "TEXT",
        text: "AB",
        insert: { x, y },
        height: 3,
        rotation: rnd() * 360,
        style: "Standard",
        halign: 0,
        valign: 0,
        widthFactor: 1,
        oblique: 0,
        generation: 0,
      });
    }
  }
  return out;
}

describe("the spatial index", () => {
  it("finds what a search of every entity finds, for picking and snapping", () => {
    const rnd = random(7);
    const entities = drawing(3000, rnd);
    const index = entityIndex(entities);
    for (let q = 0; q < 2000; q++) {
      const p = { x: rnd() * 1100 - 50, y: rnd() * 1100 - 50 };
      const tolerance = rnd() < 0.9 ? rnd() * 3 : rnd() * 60;
      const near = index.near(p, tolerance);
      expect(pick(near, p, tolerance)?.handle).toBe(pick(entities, p, tolerance)?.handle);
      expect(nearestSnap(index.near(p, tolerance), p, tolerance)).toEqual(
        nearestSnap(entities, p, tolerance),
      );
    }
  });

  it("keeps drawing order and returns far fewer than all", () => {
    const entities = drawing(3000, random(3));
    const near = entityIndex(entities).near({ x: 500, y: 500 }, 2);
    const lines = near.map((e) => e.line);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    expect(near.length).toBeLessThan(400);
  });
});
