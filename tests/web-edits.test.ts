// The editor's history (apps/web/src/edits.ts): what is shown is always the
// original entities with the done commands applied.

import { describe, expect, it } from "vitest";
import { EditError, type DxfDocumentJson, type DxfEntity } from "@cad/dxf-core";
import { edited, emptyHistory, push, redo, undo, visibleEntities } from "../apps/web/src/edits";

const base = { line: 1, layer: "0" };
const a: DxfEntity = {
  ...base,
  handle: "A",
  type: "LINE",
  start: { x: 0, y: 0 },
  end: { x: 1, y: 0 },
};
const b: DxfEntity = { ...base, handle: "B", type: "CIRCLE", center: { x: 5, y: 5 }, radius: 1 };
const original = [a, b];

describe("editor history", () => {
  it("applies, undoes and redoes commands", () => {
    let h = push(emptyHistory, original, { kind: "move", handle: "A", dx: 2, dy: 0 });
    h = push(h, original, { kind: "delete", handle: "B" });
    let now = edited(original, h.done);
    expect(now.entities.map((e) => e.handle)).toEqual(["A"]);
    expect(now.entities[0]).toMatchObject({ start: { x: 2, y: 0 } });
    expect(now.changed.get("B")).toBeNull();

    h = undo(h);
    now = edited(original, h.done);
    expect(now.entities.map((e) => e.handle)).toEqual(["A", "B"]);
    expect(now.changed.has("B")).toBe(false);

    h = redo(h);
    expect(edited(original, h.done).entities).toHaveLength(1);
    expect(undo(undo(undo(h)))).toEqual({ done: [], undone: h.done.slice().reverse() });
  });

  it("a new command clears redo", () => {
    const h = undo(push(emptyHistory, original, { kind: "delete", handle: "A" }));
    expect(push(h, original, { kind: "delete", handle: "B" }).undone).toEqual([]);
  });

  it("rejects a command that cannot apply and keeps the history", () => {
    const h = push(emptyHistory, original, { kind: "delete", handle: "A" });
    expect(() => push(h, original, { kind: "move", handle: "A", dx: 1, dy: 1 })).toThrow(EditError);
    expect(h.done).toHaveLength(1);
  });

  it("leaves out entities on frozen or switched-off layers", () => {
    const layer = (name: string, color: number, frozen: boolean) => ({
      name,
      color,
      frozen,
      linetype: "CONTINUOUS",
      lineweight: -3,
    });
    const doc = {
      layers: [layer("0", 7, false), layer("off", -7, false), layer("ice", 7, true)],
    } as DxfDocumentJson;
    const es = [a, { ...b, layer: "off" }, { ...b, handle: "C", layer: "ice" }];
    expect(visibleEntities(doc, es).map((e) => e.handle)).toEqual(["A"]);
  });
});
