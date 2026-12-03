// SceneSync (apps/web/src/sceneSync.ts) against a fake viewer: which entities
// end up hidden, and which overlays are left, after edits, undo and drags.

import { describe, expect, it } from "vitest";
import type { DxfEntity, EditResult } from "@cad/dxf-core";
import type { DxfViewer } from "dxf-viewer";
import { SceneSync as Sync } from "../apps/web/src/sceneSync";
import { drawWith } from "../apps/web/src/viewerEntity";

/** SceneSync drawing as the page does. */
class SceneSync extends Sync {
  constructor(viewer: DxfViewer) {
    super(viewer, drawWith(viewer, { dimStyles: [], version: "AC1032" }));
  }
}

function fakeViewer() {
  const hidden = new Set<number>();
  const overlays = new Set<object>();
  let hideCalls = 0;
  const setHidden = (line: number, h: boolean) => void (h ? hidden.add(line) : hidden.delete(line));
  const viewer = {
    SetEntityHidden: setHidden,
    SetEntitiesHidden: (lines: number[], h: boolean) => {
      hideCalls++;
      for (const l of lines) setHidden(l, h);
    },
    GetParsedEntity: (line: number) => ({ type: "LINE", sourceLine: line, vertices: [] }),
    AddEntityOverlay: async () => {
      const group = { position: { set() {} } };
      overlays.add(group);
      return group;
    },
    RemoveOverlay: (g: object | null) => void (g && overlays.delete(g)),
    Render() {},
  };
  return { viewer: viewer as unknown as DxfViewer, hidden, overlays, hideCalls: () => hideCalls };
}

const line: DxfEntity = {
  handle: "A",
  line: 10,
  layer: "0",
  type: "LINE",
  start: { x: 0, y: 0 },
  end: { x: 1, y: 0 },
};
const moved: DxfEntity = { ...line, start: { x: 5, y: 0 }, end: { x: 6, y: 0 } };
const lineOf = () => 10;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("SceneSync", () => {
  it("hides an edited entity, draws it again, and undo restores it", async () => {
    const { viewer, hidden, overlays } = fakeViewer();
    const sync = new SceneSync(viewer);
    sync.setEdited(new Map([["A", moved]]), lineOf);
    await settle();
    expect([...hidden]).toEqual([10]);
    expect(overlays.size).toBe(1);
    sync.setEdited(new Map(), lineOf);
    await settle();
    expect(hidden.size).toBe(0);
    expect(overlays.size).toBe(0);
  });

  it("a deleted entity is hidden with no overlay", async () => {
    const { viewer, hidden, overlays } = fakeViewer();
    new SceneSync(viewer).setEdited(new Map([["A", null]]) as EditResult, lineOf);
    await settle();
    expect([...hidden]).toEqual([10]);
    expect(overlays.size).toBe(0);
  });

  it("hides and shows many deleted entities with one call each", async () => {
    const { viewer, hidden, overlays, hideCalls } = fakeViewer();
    const sync = new SceneSync(viewer);
    const many = new Map(Array.from({ length: 1000 }, (_, i) => [`H${i}`, null])) as EditResult;
    const lines = (h: string) => Number(h.slice(1)) + 100;
    sync.setEdited(many, lines);
    expect(hidden.size).toBe(1000);
    expect(hideCalls()).toBe(1);
    sync.setEdited(new Map(), lines);
    expect(hidden.size).toBe(0);
    expect(hideCalls()).toBe(2);
    await settle();
    expect(overlays.size).toBe(0);
  });

  it("shows the entity again when its edit is undone during a cancelled drag", async () => {
    const { viewer, hidden } = fakeViewer();
    const sync = new SceneSync(viewer);
    sync.setEdited(new Map([["A", moved]]), lineOf);
    sync.dragTo(moved, { x: 1, y: 1 });
    sync.setEdited(new Map(), lineOf); // undo while dragging
    expect([...hidden]).toEqual([10]); // still hidden: the drag shows it
    sync.cancelDrag();
    expect(hidden.size).toBe(0);
  });

  it("a cancelled drag of an unedited entity shows the original again", () => {
    const { viewer, hidden } = fakeViewer();
    const sync = new SceneSync(viewer);
    sync.dragTo(line, { x: 1, y: 1 });
    expect([...hidden]).toEqual([10]);
    sync.cancelDrag();
    expect(hidden.size).toBe(0);
  });

  it("drops overlays that arrive after a newer request", async () => {
    const { viewer, overlays } = fakeViewer();
    const sync = new SceneSync(viewer);
    sync.setHighlight("select", line);
    sync.setHighlight("select", moved);
    await settle();
    expect(overlays.size).toBe(1);
    sync.dispose();
    expect(overlays.size).toBe(0);
  });

  it("draws an added dimension from its layout, hiding nothing", async () => {
    const { viewer, hidden, overlays } = fakeViewer();
    const drawn: unknown[][] = [];
    const add = viewer.AddEntityOverlay.bind(viewer);
    viewer.AddEntityOverlay = (items, opts) => {
      drawn.push(items);
      return add(items, opts);
    };
    const dim: DxfEntity = {
      handle: "new1",
      line: 0,
      layer: "DIMS",
      type: "DIMENSION",
      dimType: 0,
      flags: 32,
      style: "Standard",
      angle: 0,
      defPoint: { x: 0, y: -10 },
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 10, y: 0 },
    };
    new SceneSync(viewer).setEdited(new Map([["new1", dim]]), () => undefined);
    await settle();
    expect(hidden.size).toBe(0);
    expect(overlays.size).toBe(1);
    const types = (drawn[0] as { type: string; layer: string }[]).map((x) => x.type);
    // AutoCAD's default style centers the text on the line, cutting it in two.
    expect(types).toEqual(["LINE", "LINE", "LINE", "LINE", "SOLID", "SOLID", "MTEXT"]);
    expect((drawn[0] as { layer: string }[]).every((x) => x.layer === "DIMS")).toBe(true);
  });
});
