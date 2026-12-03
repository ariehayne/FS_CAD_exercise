import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readFixture } from "../../../tests/helpers/fixtures";
import type { EditCommand } from "./commands";
import { dimensionLayout, dimStyleOf } from "./dimensions";
import { parseDxf } from "./document";
import type { DimensionEntity, DxfEntity } from "./model";
import { saveDxf } from "./save";

const FILES = ["generated/dimensions.dxf", "generated/dimensions_r12.dxf"];

function setup(name: string) {
  const bytes = new Uint8Array(readFixture(name));
  const doc = parseDxf(bytes).document;
  const dims = doc.entities.filter((e): e is DimensionEntity => e.type === "DIMENSION");
  const lines = doc.entities.filter((e) => e.type === "LINE");
  return { bytes, doc, dims, lines };
}

/** Moves an edge (two dimensions follow), moves a text, overrides one, adds two. */
function edits(dims: DimensionEntity[], lines: DxfEntity[]): EditCommand[] {
  return [
    { kind: "move", handle: lines[0]!.handle, dx: 5, dy: -3 },
    { kind: "moveDimText", handle: dims[1]!.handle, to: { x: 125, y: 20 } },
    { kind: "setProp", handle: dims[4]!.handle, prop: "text", value: "<> mm" },
    {
      kind: "addDimension",
      handle: "new1",
      dimension: {
        dimType: 0,
        defPoint: { x: 0, y: 95 },
        defPoint2: { x: 0, y: 60 },
        defPoint3: { x: 40, y: 80 },
        angle: 0,
      },
    },
    {
      kind: "addDimension",
      handle: "new2",
      dimension: { dimType: 4, defPoint: { x: 70, y: 30 }, defPoint4: { x: 76, y: 35.29 } },
    },
  ];
}

/** Each record's raw text, by handle (blocks and entities alike). */
function recordsByHandle(text: string): Map<string, string> {
  const lines = text.split(/\r?\n/);
  const out = new Map<string, string>();
  let start = -1;
  for (let i = 0; i <= lines.length - 2; i += 2) {
    if (lines[i]!.trim() !== "0") continue;
    if (start >= 0) {
      const rec = lines.slice(start, i);
      const h = rec.findIndex((l, k) => k % 2 === 0 && l.trim() === "5");
      if (h >= 0) out.set(rec[h + 1]!.trim(), rec.join("\n"));
    }
    start = i;
  }
  return out;
}

/** Every handle in the file: code 5, and 105 in DIMSTYLE (where 5 is DIMBLK). */
function handlesIn(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let type = "";
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i]!.trim();
    if (code === "0") type = lines[i + 1]!.trim();
    // In the header, code 5 is $HANDSEED's value.
    if (type === "SECTION") continue;
    if (code === (type === "DIMSTYLE" ? "105" : "5")) out.push(lines[i + 1]!.trim().toUpperCase());
  }
  return out;
}

/** The entity types in a block, in order. */
function blockTypes(text: string, name: string): string[] {
  const lines = text.split(/\r?\n/);
  const pairs: [string, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i]!.trim(), lines[i + 1]!]);
  const at = pairs.findIndex(
    ([c, v], k) =>
      c === "0" &&
      v === "BLOCK" &&
      pairs.slice(k, k + 12).some(([c2, v2]) => c2 === "2" && v2 === name),
  );
  const types: string[] = [];
  for (let k = at + 1; k < pairs.length && pairs[k]![1] !== "ENDBLK"; k++) {
    if (pairs[k]![0] === "0") types.push(pairs[k]![1]);
  }
  return types;
}

describe.each(FILES)("saving dimensions: %s", (name) => {
  const { bytes, dims, lines } = setup(name);
  const saved = saveDxf(bytes, edits(dims, lines));
  const text = new TextDecoder().decode(saved);
  const again = parseDxf(saved).document;
  const savedDims = again.entities.filter((e): e is DimensionEntity => e.type === "DIMENSION");
  const r12 = name.includes("r12");

  it("writes the dimensions' new values, which read back as the editor had them", () => {
    const byHandle = new Map(savedDims.map((d) => [d.handle, d]));
    const bottom = byHandle.get(dims[0]!.handle)!;
    expect(bottom.defPoint2).toEqual({ x: 5, y: -3 });
    expect(bottom.defPoint3).toEqual({ x: 105, y: -3 });
    const moved = byHandle.get(dims[1]!.handle)!;
    expect(moved.textMidpoint).toEqual({ x: 125, y: 20 });
    expect(moved.flags & 128).toBe(128);
    expect(byHandle.get(dims[4]!.handle)!.text).toBe("<> mm");
  });

  it("redraws an edited dimension's block from the layout", () => {
    const d = savedDims.find((x) => x.handle === dims[0]!.handle)!;
    const layout = dimensionLayout(d, dimStyleOf(again, d))!;
    const expected = [
      ...Array(layout.extensions.length + layout.lines.length).fill("LINE"),
      ...Array(layout.arrows.length).fill("SOLID"),
      r12 ? "TEXT" : "MTEXT",
    ];
    expect(blockTypes(text, d.block!)).toEqual(expected);
  });

  it("adds new dimensions with their own blocks and fresh handles", () => {
    expect(savedDims).toHaveLength(dims.length + 2);
    const added = savedDims.slice(-2);
    expect(added.map((d) => d.dimType)).toEqual([0, 4]);
    expect(added.map((d) => d.block)).toEqual([`*D${dims.length + 1}`, `*D${dims.length + 2}`]);
    for (const d of added) expect(blockTypes(text, d.block!).length).toBeGreaterThan(2);
    // Handles are unique, and $HANDSEED is past all of them.
    const handles = handlesIn(text);
    expect(new Set(handles).size).toBe(handles.length);
    const seed = parseInt(/\$HANDSEED\r?\n\s*5\r?\n([0-9A-F]+)/i.exec(text)![1]!, 16);
    expect(Math.max(...handles.map((h) => parseInt(h, 16)))).toBeLessThan(seed);
  });

  it("leaves every record it did not edit byte for byte as it was", () => {
    const before = recordsByHandle(new TextDecoder().decode(bytes));
    const after = recordsByHandle(text);
    const touched = new Set([lines[0]!.handle, dims[0]!.handle, dims[1]!.handle, dims[4]!.handle]);
    let same = 0;
    for (const [h, rec] of before) {
      if (touched.has(h) || !after.has(h)) continue;
      // Block content of redrawn dimensions is replaced; anything else is equal.
      if (after.get(h) === rec) same++;
    }
    expect(same).toBeGreaterThan(before.size - 40);
    for (const d of dims.filter((x) => ![0, 1, 4].includes(dims.indexOf(x)) && x !== dims[1])) {
      // A dimension that followed the edge is rewritten, the rest are not.
      if (d.defPoint2?.x === 100 && d.defPoint2.y === 0) continue;
      expect(after.get(d.handle), d.handle).toBe(before.get(d.handle));
    }
  });

  it("is the same file for the same edits, and the original without edits", () => {
    expect(saveDxf(bytes, edits(dims, lines))).toEqual(saved);
    expect(saveDxf(bytes, [])).toEqual(bytes);
  });

  // Format-specific checks: each exists only for the file in that format.
  if (r12)
    it("writes R12 records without subclass markers or owners", () => {
      const tail = text.slice(text.lastIndexOf("DIMENSION"));
      expect(tail).not.toContain("AcDb");
      expect(tail).not.toMatch(/\n330\r?\n/);
      // The attachment point (71) is a DXF2000 code.
      expect(tail).not.toMatch(/\n 71\r?\n/);
    });

  if (!r12)
    it("writes a block record for each new block", () => {
      for (const d of savedDims.slice(-2)) {
        expect(text).toMatch(
          new RegExp(`BLOCK_RECORD[\\s\\S]{0,200}\\n  2\\r?\\n\\${d.block}\\r?\\n`),
        );
      }
    });

  it.skipIf(!existsSync(".venv/bin/python"))("opens in ezdxf without audit errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "dims-"));
    const file = join(dir, "saved.dxf");
    writeFileSync(file, saved);
    const script = [
      "import sys, ezdxf",
      "d = ezdxf.readfile(sys.argv[1])",
      "a = d.audit()",
      "dims = list(d.modelspace().query('DIMENSION'))",
      "print(len(a.errors), len(a.fixes), len(dims), sum(1 for x in dims if x.get_geometry_block() is not None))",
    ].join("\n");
    const out = execFileSync(".venv/bin/python", ["-I", "-c", script, file]).toString().trim();
    expect(out).toBe(`0 0 ${dims.length + 2} ${dims.length + 2}`);
  });
});

describe("saving dimension edits in other programs' files", () => {
  it("rewrites a QCAD dimension whose text was moved", () => {
    const bytes = new Uint8Array(readFixture("external/qcad/example01.dxf"));
    const doc = parseDxf(bytes).document;
    const d = doc.entities.find(
      (e): e is DimensionEntity => e.type === "DIMENSION" && e.dimType === 0,
    )!;
    const saved = parseDxf(
      saveDxf(bytes, [{ kind: "moveDimText", handle: d.handle, to: { x: 1, y: 2 } }]),
    );
    const after = saved.document.entities.find((e) => e.handle === d.handle) as DimensionEntity;
    expect(after.textMidpoint).toEqual({ x: 1, y: 2 });
    expect(saved.document.warnings.length).toBe(doc.warnings.length);
  });

  it("adds a BLOCKS section to a file without one, for the dimension's block", () => {
    const bytes = new Uint8Array(readFixture("external/ezdxf/Minimal_DXF_AC1009.dxf"));
    const saved = saveDxf(bytes, [
      {
        kind: "addDimension",
        handle: "n",
        dimension: { dimType: 4, defPoint: { x: 0, y: 0 }, defPoint4: { x: 5, y: 0 } },
      },
    ]);
    const again = parseDxf(saved).document;
    const d = again.entities.find((e): e is DimensionEntity => e.type === "DIMENSION")!;
    expect(d.block).toBe("*D1");
    const text = new TextDecoder().decode(saved);
    expect(blockTypes(text, "*D1")).toContain("LINE");
    expect(text.indexOf("BLOCKS")).toBeLessThan(text.indexOf("ENTITIES"));
  });

  it("changes only the layer of an angular dimension", () => {
    const { bytes, dims } = setup("generated/dimensions.dxf");
    const angular = dims.find((d) => d.dimType === 2)!;
    const saved = saveDxf(bytes, [
      { kind: "setProp", handle: angular.handle, prop: "layer", value: "0" },
    ]);
    expect(saved.length).toBe(bytes.length - "DIMS".length + 1);
  });
});
