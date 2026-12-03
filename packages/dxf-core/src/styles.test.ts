import { describe, expect, it } from "vitest";
import type { DxfDocumentJson, DxfEntity, Layer } from "./model";
import { parseDxf } from "./document";
import { lineStyle, mmPerUnit } from "./styles";

const layer = (name: string, over: Partial<Layer> = {}): Layer => ({
  name,
  color: 7,
  linetype: "CONTINUOUS",
  lineweight: -3,
  frozen: false,
  ...over,
});
const doc = (over: Partial<DxfDocumentJson> = {}): DxfDocumentJson => ({
  encoding: "utf-8",
  ltscale: 1,
  lwdefault: 25,
  dimStyles: [],
  layers: [layer("0"), layer("thick", { lineweight: 50, linetype: "Dashed" })],
  linetypes: [
    { name: "Continuous", description: "", pattern: [], complex: false },
    { name: "DASHED", description: "__ __", pattern: [10, -5], complex: false },
    { name: "DOT", description: ". .", pattern: [0, -2], complex: false },
  ],
  styles: [],
  entities: [],
  skipped: {},
  warnings: [],
  ...over,
});
const line = (over: Partial<DxfEntity> = {}) =>
  ({
    handle: "1",
    line: 1,
    layer: "0",
    type: "LINE",
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    ...over,
  }) as DxfEntity;

describe("lineStyle", () => {
  it("takes ByLayer values from the layer, case-insensitively", () => {
    expect(lineStyle(doc(), line({ layer: "thick" }))).toEqual({
      lineweight: 50,
      lineweightFrom: "layer",
      linetype: "DASHED",
      linetypeFrom: "layer",
      pattern: [10, -5],
    });
  });

  it("uses the entity's own values, scaled by $LTSCALE and code 48", () => {
    const s = lineStyle(
      doc({ ltscale: 2 }),
      line({ lineweight: 35, linetype: "dashed", linetypeScale: 0.5 }),
    );
    expect(s).toMatchObject({ lineweight: 35, lineweightFrom: "entity", pattern: [10, -5] });
  });

  it("falls back to $LWDEFAULT and a solid line", () => {
    expect(lineStyle(doc({ lwdefault: 18 }), line({ lineweight: -3 }))).toMatchObject({
      lineweight: 18,
      lineweightFrom: "default",
    });
    // ByBlock outside a block, an unknown layer, an unknown linetype
    const s = lineStyle(doc(), line({ lineweight: -2, linetype: "BYBLOCK" }));
    expect(s).toMatchObject({ lineweight: 25, linetype: "Continuous", pattern: [] }); // as the table spells it
    expect(lineStyle(doc(), line({ layer: "nowhere" })).lineweightFrom).toBe("default");
    expect(lineStyle(doc(), line({ linetype: "MISSING" })).pattern).toEqual([]);
  });

  it("keeps dots (zero-length elements) in a pattern", () => {
    expect(lineStyle(doc(), line({ linetype: "DOT" })).pattern).toEqual([0, -2]);
  });
});

describe("LTYPE table and header", () => {
  it("reads patterns, complex linetypes, $LTSCALE and $LWDEFAULT from a file", () => {
    const text = [
      "0",
      "SECTION",
      "2",
      "HEADER",
      "9",
      "$LTSCALE",
      "40",
      "2.5",
      "9",
      "$LWDEFAULT",
      "370",
      "18",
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
      "DASHDOT",
      "3",
      "_ . _",
      "72",
      "65",
      "73",
      "4",
      "40",
      "20",
      "49",
      "10",
      "74",
      "0",
      "49",
      "-5",
      "74",
      "0",
      "49",
      "0",
      "74",
      "0",
      "49",
      "-5",
      "74",
      "0",
      "0",
      "LTYPE",
      "2",
      "FENCE",
      "3",
      "-o-",
      "72",
      "65",
      "73",
      "2",
      "40",
      "1",
      "49",
      "0.5",
      "74",
      "4",
      "75",
      "1",
      "49",
      "-0.5",
      "74",
      "0",
      "0",
      "ENDTAB",
      "0",
      "ENDSEC",
      "0",
      "EOF",
      "",
    ].join("\n");
    const d = parseDxf(new TextEncoder().encode(text)).document;
    expect(d.ltscale).toBe(2.5);
    expect(d.lwdefault).toBe(18);
    expect(d.linetypes).toEqual([
      { name: "DASHDOT", description: "_ . _", pattern: [10, -5, 0, -5], complex: false },
      { name: "FENCE", description: "-o-", pattern: [0.5, -0.5], complex: true },
    ]);
  });

  it("converts $INSUNITS to millimetres, unitless as millimetres", () => {
    expect(mmPerUnit(1)).toBe(25.4);
    expect(mmPerUnit(6)).toBe(1000);
    expect(mmPerUnit(0)).toBe(1);
    expect(mmPerUnit(undefined)).toBe(1);
  });
});
