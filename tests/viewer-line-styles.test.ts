// The viewer fork resolves each entity's lineweight and linetype (entity,
// ByLayer, defaults) to the width and dash pattern it draws with. dxf-core
// resolves the same values for the side panel. This checks, on every test
// file, that they agree for each line, circle and arc in model space, and
// that block content takes its ByBlock style from the INSERT.

import { describe, expect, it } from "vitest";
import { lineStyle, mmPerUnit, parseDxf } from "@cad/dxf-core";
import DxfParser from "dxf-viewer/src/parser/DxfParser.js";
import { DxfScene, type SerializedBatch } from "dxf-viewer/src/DxfScene.js";
import { listFixtures, readFixture } from "./helpers/fixtures";

const quiet = async <T>(f: () => Promise<T>) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await f();
  } finally {
    Object.assign(console, { log, warn });
  }
};

async function build(text: string) {
  const dxf = new DxfParser().parseSync(text);
  const scene = new DxfScene({ sceneOptions: { suppressPaperSpace: true } });
  await quiet(() => scene.Build(dxf, []));
  return scene.scene;
}

/** Source line -> the line styles of the batches that drew it. */
function stylesByLine(batches: SerializedBatch[]) {
  const result = new Map<number, Set<number>>();
  const add = (ranges: Int32Array | undefined, style: number | null) => {
    if (!ranges || style === null) return;
    for (let i = 0; i < ranges.length; i += 3) {
      const set = result.get(ranges[i]!) ?? new Set();
      set.add(style);
      result.set(ranges[i]!, set);
    }
  };
  for (const b of batches) {
    if (b.key.blockName !== null) continue;
    if (b.chunks) for (const c of b.chunks) add(c.sourceRanges, b.key.lineType);
    else add(b.sourceRanges, b.key.lineType);
  }
  return result;
}

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

describe("line styles: viewer vs dxf-core", () => {
  for (const name of listFixtures()) {
    it(name, async () => {
      const bytes = new Uint8Array(readFixture(name));
      const { document: doc } = parseDxf(bytes);
      const scene = await build(new TextDecoder(doc.encoding).decode(bytes));
      const byLine = stylesByLine(scene.batches);
      const mm = mmPerUnit(doc.units);
      let checked = 0;
      for (const e of doc.entities) {
        if (e.type !== "LINE" && e.type !== "CIRCLE" && e.type !== "ARC") continue;
        const drawn = byLine.get(e.line);
        if (!drawn) continue; // not drawn (frozen layer, zero radius)
        const want = lineStyle(doc, e);
        for (const id of drawn) {
          const got = scene.lineStyles[id]!;
          const where = `${e.type} ${e.handle}`;
          expect(got.lineweight, where).toBe(want.lineweight);
          expect(close(got.width, want.lineweight / 100 / mm), where).toBe(true);
          expect(got.pattern.length, where).toBe(want.pattern.length);
          got.pattern.forEach((x, i) => expect(close(x, want.pattern[i]!), where).toBe(true));
        }
        checked++;
      }
      if (/linetypes|lineweights|bracket/.test(name)) expect(checked).toBeGreaterThan(10);
    });
  }
});

describe("line styles in blocks", () => {
  const dxf = (insertStyle: string, lineStyle: string) =>
    [
      "0",
      "SECTION",
      "2",
      "HEADER",
      "9",
      "$INSUNITS",
      "70",
      "4",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "TABLES",
      "0",
      "TABLE",
      "2",
      "LTYPE",
      "0",
      "LTYPE",
      "2",
      "DASHED",
      "73",
      "2",
      "40",
      "3",
      "49",
      "2",
      "74",
      "0",
      "49",
      "-1",
      "74",
      "0",
      "0",
      "ENDTAB",
      "0",
      "TABLE",
      "2",
      "LAYER",
      "0",
      "LAYER",
      "2",
      "0",
      "62",
      "7",
      "6",
      "CONTINUOUS",
      "370",
      "18",
      "0",
      "LAYER",
      "2",
      "THICK",
      "62",
      "1",
      "6",
      "CONTINUOUS",
      "370",
      "70",
      "0",
      "ENDTAB",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "BLOCKS",
      "0",
      "BLOCK",
      "2",
      "B",
      "8",
      "0",
      "70",
      "0",
      "10",
      "0",
      "20",
      "0",
      "0",
      "LINE",
      "8",
      "0",
      lineStyle,
      "10",
      "0",
      "20",
      "0",
      "11",
      "1",
      "21",
      "0",
      "0",
      "ENDBLK",
      "0",
      "ENDSEC",
      "0",
      "SECTION",
      "2",
      "ENTITIES",
      "0",
      "INSERT",
      "8",
      "THICK",
      insertStyle,
      "2",
      "B",
      "10",
      "5",
      "20",
      "5",
      "0",
      "ENDSEC",
      "0",
      "EOF",
      "",
    ].join("\n");
  const styleOfInsert = async (text: string) => {
    const scene = await build(text);
    const lines = scene.batches.filter((b) => b.key.blockName === null && b.key.lineType !== null);
    expect(lines).toHaveLength(1);
    return scene.lineStyles[lines[0]!.key.lineType!]!;
  };

  it("ByBlock takes the INSERT's lineweight and linetype", async () => {
    const s = await styleOfInsert(dxf("370\n35\n6\nDASHED", "370\n-2\n6\nBYBLOCK"));
    expect(s).toEqual({ lineweight: 35, width: 0.35, pattern: [2, -1] });
  });

  it("the block's own values win over the INSERT's", async () => {
    const s = await styleOfInsert(dxf("370\n35\n6\nDASHED", "370\n50\n6\nCONTINUOUS"));
    expect(s).toEqual({ lineweight: 50, width: 0.5, pattern: [] });
  });

  it("ByLayer content on block layer 0 takes the INSERT's layer", async () => {
    const s = await styleOfInsert(dxf("370\n35", "370\n-1"));
    expect(s.lineweight).toBe(70); // layer THICK, not layer 0's 18
  });
});
