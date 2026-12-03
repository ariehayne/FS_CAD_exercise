// 100,000 lines: what the app does with a large drawing, timed. The limits
// are several times what a laptop takes (see docs/PERFORMANCE.md), so they
// catch a change that makes something much slower (say, from linear to
// quadratic), not normal variation between machines.

import { beforeAll, describe, expect, it } from "vitest";
import {
  applyCommands,
  entitiesInBox,
  entityIndex,
  nearestSnap,
  parseDxf,
  pick,
  saveDxf,
  type DxfDocumentJson,
  type EditCommand,
} from "@cad/dxf-core";
import { largeDxf } from "./helpers/largeDxf";

const COUNT = 100_000;
let bytes: Uint8Array;
let doc: DxfDocumentJson;

/** Runs f, checks it took under `limit` ms, returns its result. */
function within<T>(limit: number, f: () => T): T {
  const start = performance.now();
  const out = f();
  const took = performance.now() - start;
  expect(took, `took ${took.toFixed(0)} ms`).toBeLessThan(limit);
  return out;
}

describe("a drawing of 100,000 lines", { timeout: 60_000 }, () => {
  beforeAll(() => {
    bytes = new TextEncoder().encode(largeDxf(COUNT));
  });

  it("parses in a few seconds at most", () => {
    doc = within(5000, () => parseDxf(bytes).document);
    expect(doc.entities).toHaveLength(COUNT + 8);
    expect(doc.warnings).toEqual([]);
  });

  it("saves unedited as the same bytes, at once", () => {
    expect(within(200, () => saveDxf(bytes, []))).toEqual(bytes);
  });

  it("applies edits fast enough for every drag move", () => {
    const e = doc.entities[50_000]!;
    const move: EditCommand = { kind: "move", handle: e.handle, dx: 1, dy: 1 };
    applyCommands(doc.entities, [move], doc); // the lookup is built once per drawing
    const r = within(30, () => applyCommands(doc.entities, [move], doc));
    expect(r.size).toBe(1);
  });

  it("deletes 75,000 entities in one step quickly", () => {
    const dels = doc.entities
      .slice(0, 75_000)
      .map((e): EditCommand => ({ kind: "delete", handle: e.handle }));
    expect(within(1000, () => applyCommands(doc.entities, dels, doc)).size).toBe(75_000);
  });

  it("picks and snaps under the cursor in well under a frame, with the index", () => {
    const index = within(3000, () => entityIndex(doc.entities));
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      const p = { x: (i * 37) % 3000, y: (i * 53) % 3000 };
      const near = index.near(p, 2);
      expect(pick(near, p, 2)?.handle).toBe(pick(doc.entities, p, 2)?.handle);
      nearestSnap(near, p, 2);
    }
    const each = (performance.now() - start) / 100;
    // Each iteration also runs the full pick it is compared with (~35 ms).
    expect(each).toBeLessThan(200);
    const fast = performance.now();
    for (let i = 0; i < 100; i++) {
      const p = { x: (i * 37) % 3000, y: (i * 53) % 3000 };
      const near = index.near(p, 2);
      pick(near, p, 2);
      nearestSnap(near, p, 2);
    }
    expect((performance.now() - fast) / 100).toBeLessThan(5);
  });

  it("selects with a box over a quarter of it quickly", () => {
    const window = within(500, () =>
      entitiesInBox(doc.entities, { x: 0, y: 0 }, { x: 1580, y: 1580 }, false),
    );
    const crossing = within(1000, () =>
      entitiesInBox(doc.entities, { x: 0, y: 0 }, { x: 1580, y: 1580 }, true),
    );
    expect(window.length).toBeGreaterThan(20_000);
    expect(crossing.length).toBeGreaterThanOrEqual(window.length);
  });

  it("saves 1,000 moved lines and 50,000 deleted ones correctly", () => {
    const moves = doc.entities
      .slice(0, 1000)
      .map((e): EditCommand => ({ kind: "move", handle: e.handle, dx: 1, dy: 0 }));
    const dels = doc.entities
      .slice(10_000, 60_000)
      .map((e): EditCommand => ({ kind: "delete", handle: e.handle }));
    const saved = within(10_000, () => saveDxf(bytes, [...moves, ...dels]));
    const again = parseDxf(saved).document;
    expect(again.entities).toHaveLength(COUNT + 8 - 50_000);
    const first = again.entities[0]!;
    expect(first.type === "LINE" && first.start.x).toBe(1);
  });
});
