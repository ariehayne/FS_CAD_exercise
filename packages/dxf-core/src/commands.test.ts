import { describe, expect, it } from "vitest";
import { applyCommands, EditError } from "./commands";
import type { TextEntity } from "./model";

const text = (over: Partial<TextEntity>): TextEntity => ({
  type: "TEXT",
  handle: "T1",
  line: 1,
  layer: "0",
  insert: { x: 0, y: 0 },
  alignPoint: { x: 5, y: 5 },
  height: 2.5,
  rotation: 0,
  text: "קומה 3",
  style: "STANDARD",
  halign: 1,
  valign: 0,
  widthFactor: 1,
  oblique: 0,
  generation: 0,
  ...over,
});

describe("applyCommands: TEXT insert", () => {
  it("moves the alignment point too when the text is aligned by it", () => {
    const r = applyCommands(
      [text({})],
      [{ kind: "setProp", handle: "T1", prop: "insert", value: { x: 100, y: 100 } }],
    );
    expect(r.get("T1")).toMatchObject({
      insert: { x: 100, y: 100 },
      alignPoint: { x: 105, y: 105 },
    });
  });

  it("leaves the alignment point alone for left/baseline text", () => {
    const r = applyCommands(
      [text({ halign: 0, valign: 0 })],
      [{ kind: "setProp", handle: "T1", prop: "insert", value: { x: 100, y: 100 } }],
    );
    expect(r.get("T1")).toMatchObject({ insert: { x: 100, y: 100 }, alignPoint: { x: 5, y: 5 } });
  });

  it("returns only touched entities and never mutates the input", () => {
    const input = [text({}), text({ handle: "T2" })];
    const r = applyCommands(input, [{ kind: "move", handle: "T1", dx: 1, dy: 1 }]);
    expect([...r.keys()]).toEqual(["T1"]);
    expect(input[0]!.insert).toEqual({ x: 0, y: 0 });
  });
});

describe("applyCommands: value checks", () => {
  const bad: [string, unknown][] = [
    ["layer", "a<b>"],
    ["layer", "x".repeat(256)],
    ["layer", ""],
    ["text", "tab\there"],
    ["text", "nul\u0000"],
    ["text", "x".repeat(256)],
  ];
  it.each(bad)("rejects %s = %j", (prop, value) => {
    expect(() =>
      applyCommands([text({})], [{ kind: "setProp", handle: "T1", prop, value: value as string }]),
    ).toThrow(EditError);
  });

  it("rejects a move that overflows to Infinity", () => {
    const far = text({ insert: { x: 1e308, y: 0 }, alignPoint: { x: 1e308, y: 0 } });
    expect(() => applyCommands([far], [{ kind: "move", handle: "T1", dx: 1e308, dy: 0 }])).toThrow(
      /too far away/,
    );
    expect(() =>
      applyCommands(
        [far],
        [{ kind: "setProp", handle: "T1", prop: "insert", value: { x: -1e308, y: 0 } }],
      ),
    ).toThrow(EditError);
  });

  it("accepts Hebrew layer names and 255-character TEXT", () => {
    const r = applyCommands(
      [text({})],
      [
        { kind: "setProp", handle: "T1", prop: "layer", value: "קירות-חיצוניים 2" },
        { kind: "setProp", handle: "T1", prop: "text", value: "א".repeat(255) },
      ],
    );
    expect(r.get("T1")).toMatchObject({ layer: "קירות-חיצוניים 2" });
  });
});
