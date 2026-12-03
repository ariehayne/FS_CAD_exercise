// The editor's history (apps/web/src/edits.ts): what is shown is always the
// original entities with the done commands applied.

import { describe, expect, it } from "vitest";
import { EditError, type DxfDocumentJson, type DxfEntity, type EditCommand } from "@cad/dxf-core";
import {
  allCommands,
  commandsOf,
  edited,
  emptyHistory,
  push,
  redo,
  undo,
  visibleEntities,
} from "../apps/web/src/edits";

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

  it("undoes and redoes a group of commands as one step", () => {
    const both: EditCommand[] = [
      { kind: "delete", handle: "A" },
      { kind: "delete", handle: "B" },
    ];
    let h = push(emptyHistory, original, both);
    expect(edited(original, h.done).entities).toEqual([]);
    expect(commandsOf(h.done)).toEqual(both);
    h = undo(h);
    expect(edited(original, h.done).entities).toHaveLength(2);
    expect(redo(h).done).toEqual([both]);
    // A group that cannot apply as a whole is refused.
    expect(() =>
      push(emptyHistory, original, [
        { kind: "delete", handle: "A" },
        { kind: "delete", handle: "A" },
      ]),
    ).toThrow(EditError);
    // Undone steps in the order redo applies them.
    const later = undo(
      undo(push(push(emptyHistory, original, both.slice(0, 1)), original, both.slice(1))),
    );
    expect(allCommands(later)).toEqual(both);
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

describe("added dimensions", () => {
  it("are listed after the file's entities, and go away on undo", () => {
    const h = push(emptyHistory, original, {
      kind: "addDimension",
      handle: "new1",
      dimension: { dimType: 4, defPoint: { x: 5, y: 5 }, defPoint4: { x: 6, y: 5 } },
    });
    const now = edited(original, h.done, { dimStyles: [], currentLayer: "DIMS" });
    expect(now.entities.map((e) => e.handle)).toEqual(["A", "B", "new1"]);
    expect(now.entities[2]).toMatchObject({ type: "DIMENSION", layer: "DIMS", line: 0 });
    expect(edited(original, undo(h).done).entities.map((e) => e.handle)).toEqual(["A", "B"]);
  });

  it("follow the circle they were put on", () => {
    let h = push(emptyHistory, original, {
      kind: "addDimension",
      handle: "new1",
      dimension: { dimType: 4, defPoint: { x: 5, y: 5 }, defPoint4: { x: 6, y: 5 } },
    });
    h = push(h, original, { kind: "move", handle: "B", dx: 2, dy: 0 });
    const dim = edited(original, h.done).entities.find((e) => e.handle === "new1")!;
    expect(dim).toMatchObject({ defPoint: { x: 7, y: 5 }, defPoint4: { x: 8, y: 5 } });
  });
});
