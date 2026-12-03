// SceneSync (apps/web/src/sceneSync.ts) against a fake viewer: which entities
// end up hidden, and which overlays are left, after edits, undo and drags.

import { describe, expect, it } from "vitest";
import type { DxfEntity, EditResult } from "@cad/dxf-core";
import type { DxfViewer } from "dxf-viewer";
import { SceneSync } from "../apps/web/src/sceneSync";

function fakeViewer() {
  const hidden = new Set<number>();
  const overlays = new Set<object>();
  const viewer = {
    SetEntityHidden: (line: number, h: boolean) =>
      void (h ? hidden.add(line) : hidden.delete(line)),
    GetParsedEntity: (line: number) => ({ type: "LINE", sourceLine: line, vertices: [] }),
    AddEntityOverlay: async () => {
      const group = { position: { set() {} } };
      overlays.add(group);
      return group;
    },
    RemoveOverlay: (g: object | null) => void (g && overlays.delete(g)),
    Render() {},
  };
  return { viewer: viewer as unknown as DxfViewer, hidden, overlays };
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
});
