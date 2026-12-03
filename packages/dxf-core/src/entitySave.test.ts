// Adding a LINE, CIRCLE or TEXT: the command, and the record written on save.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readFixture } from "../../../tests/helpers/fixtures";
import { applyCommands, EditError, type EditCommand } from "./commands";
import { parseDxf } from "./document";
import type { CircleEntity, LineEntity, TextEntity } from "./model";
import { saveDxf } from "./save";

const load = (name: string) => new Uint8Array(readFixture(name));

const ADD: EditCommand[] = [
  {
    kind: "addEntity",
    handle: "new1",
    entity: { type: "LINE", start: { x: 1, y: 2 }, end: { x: 31.5, y: -4 } },
  },
  {
    kind: "addEntity",
    handle: "new2",
    entity: { type: "CIRCLE", center: { x: 10, y: 10 }, radius: 2.25, layer: "0" },
  },
  {
    kind: "addEntity",
    handle: "new3",
    entity: { type: "TEXT", insert: { x: 5, y: -8 }, text: "קומה 3 – Level 3", height: 2.5 },
  },
];

describe("addEntity", () => {
  const doc = parseDxf(load("external/qcad/bracket.dxf")).document;

  it("adds entities on the current layer, text in the current style", () => {
    const r = applyCommands(doc.entities, ADD, doc);
    const line = r.get("new1") as LineEntity;
    expect(line).toMatchObject({ type: "LINE", line: 0, start: { x: 1, y: 2 } });
    expect(line.layer).toBe(doc.currentLayer ?? "0");
    expect(r.get("new2")).toMatchObject({ type: "CIRCLE", radius: 2.25, layer: "0" });
    const text = r.get("new3") as TextEntity;
    expect(text).toMatchObject({ type: "TEXT", rotation: 0, halign: 0, valign: 0 });
    expect(doc.styles.map((s) => s.name)).toContain(text.style);
  });

  it("can be moved, edited and deleted by later commands", () => {
    const r = applyCommands(
      doc.entities,
      [
        ...ADD,
        { kind: "move", handle: "new1", dx: 1, dy: 1 },
        { kind: "setProp", handle: "new2", prop: "radius", value: 4 },
        { kind: "delete", handle: "new3" },
      ],
      doc,
    );
    expect((r.get("new1") as LineEntity).start).toEqual({ x: 2, y: 3 });
    expect((r.get("new2") as CircleEntity).radius).toBe(4);
    expect(r.get("new3")).toBeNull();
  });

  it.each([
    [{ type: "LINE", start: { x: 1, y: 1 }, end: { x: 1, y: 1 } }, "same point"],
    [{ type: "CIRCLE", center: { x: 0, y: 0 }, radius: 0 }, "radius"],
    [{ type: "CIRCLE", center: { x: 0, y: "a" }, radius: 1 }, "numbers"],
    [{ type: "TEXT", insert: { x: 0, y: 0 }, text: " ", height: 1 }, "no text"],
    [{ type: "TEXT", insert: { x: 0, y: 0 }, text: "a\nb", height: 1 }, "line breaks"],
    [{ type: "TEXT", insert: { x: 0, y: 0 }, text: "a", height: -1 }, "height"],
    [
      { type: "TEXT", insert: { x: 0, y: 0 }, text: "a", height: 1, style: "Nope" },
      "no text style",
    ],
    [{ type: "LINE", start: { x: 0, y: 0 }, end: { x: 2e12, y: 0 } }, "±1e12"],
    [{ type: "ARC", center: { x: 0, y: 0 } }, "cannot be added"],
    [{ type: "LINE", start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, layer: "a/b" }, "name"],
  ])("refuses %j", (entity, why) => {
    const cmd = { kind: "addEntity", handle: "x", entity } as EditCommand;
    expect(() => applyCommands(doc.entities, [cmd], doc)).toThrow(EditError);
    expect(() => applyCommands(doc.entities, [cmd], doc)).toThrow(why);
  });

  it("refuses blank text, also when it is set afterwards (it would be invisible)", () => {
    const set = (value: string): EditCommand => ({
      kind: "setProp",
      handle: "new3",
      prop: "text",
      value,
    });
    for (const value of ["", "   "])
      expect(() => applyCommands(doc.entities, [...ADD, set(value)], doc)).toThrow(
        "cannot be empty",
      );
    const mtext = doc.entities.find((e) => e.type === "MTEXT");
    if (mtext)
      expect(() =>
        applyCommands(doc.entities, [{ ...set(""), handle: mtext.handle }], doc),
      ).toThrow("cannot be empty");
  });

  it("puts new entities on $CLAYER spelled as the layer table has it", () => {
    const dxf = [
      ["0", "SECTION"],
      ["2", "HEADER"],
      ["9", "$CLAYER"],
      ["8", "walls"],
      ["0", "ENDSEC"],
      ["0", "SECTION"],
      ["2", "TABLES"],
      ["0", "TABLE"],
      ["2", "LAYER"],
      ["0", "LAYER"],
      ["2", "Walls"],
      ["70", "0"],
      ["62", "1"],
      ["6", "CONTINUOUS"],
      ["0", "ENDTAB"],
      ["0", "ENDSEC"],
      ["0", "SECTION"],
      ["2", "ENTITIES"],
      ["0", "ENDSEC"],
      ["0", "EOF"],
    ]
      .map(([c, v]) => `${c}\n${v}\n`)
      .join("");
    const small = parseDxf(new TextEncoder().encode(dxf)).document;
    expect(small.currentLayer).toBe("Walls");
    expect(applyCommands(small.entities, [ADD[0]!], small).get("new1")!.layer).toBe("Walls");
  });

  it("refuses a handle in use", () => {
    const cmd = { ...ADD[0]!, handle: doc.entities[0]!.handle } as EditCommand;
    expect(() => applyCommands(doc.entities, [cmd], doc)).toThrow("already in use");
  });
});

describe.each([
  "external/qcad/bracket.dxf", // R2000-style, with handles
  "generated/dimensions_r12.dxf", // R12
  "generated/hebrew_r2000_cp1255.dxf", // a code page, not UTF-8
])("saving added entities: %s", (name) => {
  const bytes = load(name);
  const before = parseDxf(bytes);
  const saved = saveDxf(bytes, ADD);
  const after = parseDxf(saved);
  const added = after.document.entities.slice(before.document.entities.length);

  it("writes them at the end of ENTITIES, as they are in the editor", () => {
    expect(added.map((e) => e.type)).toEqual(["LINE", "CIRCLE", "TEXT"]);
    const [line, circle, text] = added as [LineEntity, CircleEntity, TextEntity];
    expect(line.start).toEqual({ x: 1, y: 2 });
    expect(line.end).toEqual({ x: 31.5, y: -4 });
    expect(circle.center).toEqual({ x: 10, y: 10 });
    expect(circle.radius).toBe(2.25);
    expect(text).toMatchObject({ text: "קומה 3 – Level 3", height: 2.5, rotation: 0 });
    expect(text.insert).toEqual({ x: 5, y: -8 });
  });

  it("gives them fresh handles when the file has handles, and moves $HANDSEED on", () => {
    const seed = before.structure.header.get("$HANDSEED")?.[0]?.value.trim();
    const handles = after.document.entities.map((e) => e.handle);
    expect(new Set(handles).size).toBe(handles.length);
    if (seed === undefined) return;
    const newSeed = after.structure.header.get("$HANDSEED")![0]!.value.trim();
    for (const e of added) expect(parseInt(e.handle, 16)).toBeLessThan(parseInt(newSeed, 16));
  });

  it("only inserts: every original byte is still there, in order", () => {
    // Taking out the added records (and the new $HANDSEED) gives back the original.
    const s = after.structure;
    const first = s.entities.find((r) => r.handle === added[0]!.handle)!;
    const last = s.entities.find((r) => r.handle === added.at(-1)!.handle)!;
    const cut = new Uint8Array([
      ...saved.subarray(0, s.tokens[first.start]!.start),
      ...saved.subarray(s.tokens[last.end - 1]!.end),
    ]);
    const seed = before.structure.header.get("$HANDSEED")?.[0];
    if (seed === undefined) {
      expect(Buffer.from(cut).equals(Buffer.from(bytes))).toBe(true);
      return;
    }
    const newSeed = s.header.get("$HANDSEED")![0]!;
    const restored = new Uint8Array([
      ...cut.subarray(0, newSeed.valueStart),
      ...bytes.subarray(seed.valueStart, seed.valueEnd),
      ...cut.subarray(newSeed.valueEnd),
    ]);
    expect(Buffer.from(restored).equals(Buffer.from(bytes))).toBe(true);
  });

  it("is the same file for the same edits; one added and deleted again is not written", () => {
    expect(saveDxf(bytes, ADD)).toEqual(saved);
    const gone = saveDxf(bytes, [...ADD, { kind: "delete", handle: "new2" }]);
    expect(parseDxf(gone).document.entities.slice(before.document.entities.length)).toHaveLength(2);
  });

  it.skipIf(!existsSync(".venv/bin/python"))("opens in ezdxf without audit errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "added-"));
    const file = join(dir, "saved.dxf");
    writeFileSync(file, saved);
    const script = [
      "import re, sys, ezdxf",
      "d = ezdxf.readfile(sys.argv[1])",
      "a = d.audit()",
      "t = [e for e in d.modelspace() if e.dxftype() == 'TEXT'][-1].dxf.text",
      // A file without a code page for Hebrew holds it as \U+05E7 escapes, which ezdxf leaves as they are.
      "t = re.sub(r'\\\\U\\+([0-9A-Fa-f]{4})', lambda m: chr(int(m.group(1), 16)), t)",
      "print(len(a.errors), len(a.fixes), len(d.modelspace()), t)",
    ].join("\n");
    const out = execFileSync(".venv/bin/python", ["-I", "-c", script, file]).toString().trim();
    const count = before.structure.entities.length + 3;
    expect(out).toBe(`0 0 ${count} קומה 3 – Level 3`);
  });
});
