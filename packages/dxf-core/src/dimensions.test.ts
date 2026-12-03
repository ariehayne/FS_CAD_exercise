import { describe, expect, it } from "vitest";
import { readFixture } from "../../../tests/helpers/fixtures";
import {
  defaultTextMidpoint,
  dimensionLayout,
  dimensionText,
  dimStyleOf,
  DIMSTYLE_DEFAULTS,
  measure,
  plainText,
  type DimStyle,
} from "./dimensions";
import { parseDxf, type ParsedDxf } from "./document";
import type { DimensionEntity, Vec2 } from "./model";

const load = (name: string) => parseDxf(new Uint8Array(readFixture(name)));
const dims = (p: ParsedDxf) =>
  p.document.entities.filter((e): e is DimensionEntity => e.type === "DIMENSION");

/** The text the writing program put in the dimension's block (its first TEXT or MTEXT). */
function blockText(p: ParsedDxf, name: string): string | null {
  const t = p.structure.tokens;
  let i = t.findIndex(
    (x, k) =>
      x.code === 0 &&
      x.value === "BLOCK" &&
      t.slice(k, k + 12).some((y) => y.code === 2 && y.value === name),
  );
  for (; i >= 0 && i < t.length; i++) {
    if (t[i]!.code === 0 && t[i]!.value === "ENDBLK") return null;
    if (t[i]!.code === 0 && (t[i]!.value === "MTEXT" || t[i]!.value === "TEXT")) {
      let j = i + 1;
      while (t[j]!.code !== 1) j++;
      return t[j]!.value;
    }
  }
  return null;
}

const style = (over: Partial<DimStyle> = {}): DimStyle => ({
  ...DIMSTYLE_DEFAULTS,
  name: "T",
  asz: 2.5,
  txt: 2.5,
  gap: 0.625,
  exo: 0.625,
  exe: 1.25,
  dec: 2,
  zin: 8,
  ...over,
});

const dim = (over: Partial<DimensionEntity>): DimensionEntity => ({
  type: "DIMENSION",
  handle: "D",
  line: 1,
  layer: "0",
  dimType: 0,
  flags: 32,
  style: "T",
  defPoint: { x: 0, y: 0 },
  ...over,
});

const close = (a: Vec2, b: Vec2) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe("DIMSTYLE", () => {
  it("reads the table, with the header's values for what a style leaves out", () => {
    const p = load("generated/dimensions.dxf");
    const iso = p.document.dimStyles.find((s) => s.name === "ISO25")!;
    expect(iso).toMatchObject({ tad: 1, asz: 2.5, txt: 2.5, dec: 2, gap: 0.625, zin: 8 });
    expect(iso.tih).toBe(false);
    expect(p.document.dimStyle).toBe("ISO25");
    expect(p.document.currentLayer).toBe("0");
  });

  it("applies a dimension's own overrides (XDATA DSTYLE) on top of its style", () => {
    const p = load("external/qcad/example01.dxf");
    const d = dims(p)[0]!;
    expect(d.overrides).toMatchObject({ "41": "2.5", "78": expect.stringContaining("8") });
    expect(dimStyleOf(p.document, d)).toMatchObject({ asz: 2.5, zin: 8, azin: 3 });
  });

  it("falls back to STANDARD, then AutoCAD's defaults, for an unknown style", () => {
    expect(dimStyleOf({ dimStyles: [] }, dim({ style: "NOPE" })).asz).toBe(0.18);
    expect(
      dimStyleOf({ dimStyles: [style({ name: "Standard" })] }, dim({ style: "NOPE" })).asz,
    ).toBe(2.5);
  });
});

describe("measure and text", () => {
  it("gives the text the writing program drew, for every dimension type", () => {
    // Each file's dimensions carry the text ezdxf / QCAD put in their blocks.
    for (const name of [
      "generated/dimensions.dxf",
      "external/ezdxf/uncommon.dxf",
      "external/qcad/example01.dxf",
    ]) {
      const p = load(name);
      let checked = 0;
      for (const d of dims(p)) {
        const drawn = blockText(p, d.block!);
        if (drawn === null) continue;
        const ours = plainText(dimensionText(d, dimStyleOf(p.document, d)));
        expect(ours, `${name} ${d.handle}`).toBe(plainText(drawn).replace("∅", "Ø"));
        checked++;
      }
      expect(checked).toBeGreaterThanOrEqual(8);
    }
  });

  it("measures each type", () => {
    const p = load("generated/dimensions.dxf");
    const values = dims(p).map((d) => [d.dimType, measure(d)]);
    const expected = [
      100,
      60,
      Math.hypot(60, 20),
      40 * Math.cos(Math.PI / 6) + 20 * 0.5,
      40,
      12,
      16,
      15,
      135,
      120,
    ];
    values.forEach(([, v], i) => expect(v).toBeCloseTo(expected[i]!, 1));
    expect(values.map(([t]) => t)).toEqual([0, 0, 0, 0, 0, 4, 3, 4, 2, 5]);
  });

  it("formats with the style's decimals, separator, zero suppression and DIMPOST", () => {
    const d = dim({ defPoint2: { x: 0, y: 0 }, defPoint3: { x: 12.5, y: 0 } });
    expect(dimensionText(d, style({ dec: 3, zin: 0 }))).toBe("12.500");
    expect(dimensionText(d, style({ dec: 3, zin: 8 }))).toBe("12.5");
    expect(dimensionText(d, style({ dec: 0 }))).toBe("13");
    expect(dimensionText(d, style({ dsep: "," }))).toBe("12,5");
    expect(dimensionText(d, style({ post: "<> mm" }))).toBe("12.5 mm");
    expect(dimensionText(d, style({ post: "mm" }))).toBe("12.5mm");
    expect(dimensionText(d, style({ lfac: 2 }))).toBe("25");
    const small = dim({ defPoint2: { x: 0, y: 0 }, defPoint3: { x: 0.5, y: 0 } });
    expect(dimensionText(small, style({ zin: 4 }))).toBe(".50");
    expect(dimensionText(small, style({ zin: 12 }))).toBe(".5");
  });

  it("applies the text override: <> is the value, a space hides the text", () => {
    const d = dim({ defPoint2: { x: 0, y: 0 }, defPoint3: { x: 10, y: 0 } });
    expect(dimensionText({ ...d, text: "<> typ." }, style())).toBe("10 typ.");
    expect(dimensionText({ ...d, text: "ten" }, style())).toBe("ten");
    expect(dimensionText({ ...d, text: " " }, style())).toBe("");
    expect(dimensionText({ ...d, text: "" }, style())).toBe("10");
  });

  it("measures a rotated linear dimension along its angle only", () => {
    const d = dim({ defPoint2: { x: 0, y: 0 }, defPoint3: { x: 30, y: 40 } });
    expect(measure(d)).toBeCloseTo(30);
    expect(measure({ ...d, angle: 90 })).toBeCloseTo(40);
    expect(measure({ ...d, dimType: 1 })).toBeCloseTo(50);
  });
});

describe("layout", () => {
  it("puts the text where ezdxf does by default for linear dimensions", () => {
    const p = load("generated/dimensions.dxf");
    for (const d of dims(p).filter((d) => d.dimType === 0 && Math.abs(d.angle ?? 0) <= 90)) {
      const at = defaultTextMidpoint(d, dimStyleOf(p.document, d))!;
      close(at, d.textMidpoint!);
    }
  });

  it("lays out a horizontal dimension: extension lines, dimension line, arrows, text above", () => {
    const d = dim({
      defPoint: { x: 50, y: -15 },
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 100, y: 0 },
    });
    const s = style({ tad: 1, tih: false });
    const layout = dimensionLayout(d, s)!;
    expect(layout.extensions).toHaveLength(2);
    close(layout.extensions[0]![0], { x: 0, y: -0.625 });
    close(layout.extensions[0]![1], { x: 0, y: -16.25 });
    expect(layout.lines).toHaveLength(1);
    close(layout.lines[0]![0], { x: 0, y: -15 });
    close(layout.lines[0]![1], { x: 100, y: -15 });
    // Arrow tips on the ends, pointing outward (their bodies inside).
    close(layout.arrows[0]![0], { x: 0, y: -15 });
    expect(layout.arrows[0]![1].x).toBeCloseTo(2.5);
    close(layout.arrows[1]![0], { x: 100, y: -15 });
    expect(layout.arrows[1]![1].x).toBeCloseTo(97.5);
    expect(layout.text).toMatchObject({ content: "100", rotation: 0, height: 2.5 });
    close(layout.text!.at, { x: 50, y: -15 + 0.625 + 1.25 });
  });

  it("cuts the dimension line around text centered on it", () => {
    const d = dim({
      defPoint: { x: 50, y: -15 },
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 100, y: 0 },
    });
    const layout = dimensionLayout(d, style({ tad: 0 }))!;
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0]![1].x).toBeLessThan(50 - layout.text!.width / 2);
    expect(layout.lines[1]![0].x).toBeGreaterThan(50 + layout.text!.width / 2);
  });

  it("runs the dimension line on to text moved past its end", () => {
    const d = dim({
      defPoint: { x: 50, y: -15 },
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 100, y: 0 },
      textMidpoint: { x: 130, y: -13 },
      flags: 32 | 128,
    });
    const layout = dimensionLayout(d, style({ tad: 1, tih: false }))!;
    const end = Math.max(...layout.lines.flat().map((p) => p.x));
    expect(end).toBeCloseTo(130 + layout.text!.width / 2);
  });

  it("turns arrows outward when they do not fit", () => {
    const d = dim({
      defPoint: { x: 0, y: -5 },
      defPoint2: { x: 0, y: 0 },
      defPoint3: { x: 3, y: 0 },
    });
    const layout = dimensionLayout(d, style())!;
    expect(layout.arrows[0]![1].x).toBeLessThan(0);
    expect(layout.arrows[1]![1].x).toBeGreaterThan(3);
  });

  it("keeps text along a sloped line readable, and above it", () => {
    // Aligned, from right to left: the text must not be upside down.
    const d = dim({
      dimType: 1,
      defPoint: { x: 40, y: 90 },
      defPoint2: { x: 100, y: 60 },
      defPoint3: { x: 40, y: 80 },
    });
    const layout = dimensionLayout(d, style({ tad: 1, tih: false }))!;
    expect(Math.abs(layout.text!.rotation)).toBeLessThan(90);
    expect(layout.text!.rotation).toBeCloseTo((Math.atan2(-20, 60) * 180) / Math.PI);
  });

  it("lays out radius and diameter dimensions from the circle point", () => {
    const r = dimensionLayout(
      dim({ dimType: 4, flags: 36, defPoint: { x: 0, y: 0 }, defPoint4: { x: 10, y: 0 } }),
      style({ tad: 1, toh: false }),
    )!;
    expect(r.text!.content).toBe("R10");
    close(r.arrows[0]![0], { x: 10, y: 0 });
    expect(r.arrows[0]![1].x).toBeLessThan(10); // inside, pointing out to the circle
    expect(r.text!.at.x).toBeGreaterThan(10); // outside the circle
    const dd = dimensionLayout(
      dim({ dimType: 3, flags: 35, defPoint: { x: -10, y: 0 }, defPoint4: { x: 10, y: 0 } }),
      style({ tad: 1, tih: false }),
    )!;
    expect(dd.text!.content).toBe("%%c20");
    expect(dd.arrows).toHaveLength(2);
    close(dd.text!.at, { x: 0, y: 0.625 + 1.25 });
  });

  it("ends a radius line before text the user put on it", () => {
    const d = dim({
      dimType: 4,
      flags: 36 | 128,
      defPoint: { x: 0, y: 0 },
      defPoint4: { x: 10, y: 0 },
      textMidpoint: { x: 20, y: 0 },
    });
    const layout = dimensionLayout(d, style({ tad: 1, toh: false }))!;
    const end = Math.max(...layout.lines.flat().map((p) => p.x));
    expect(end).toBeCloseTo(20 - layout.text!.width / 2 - 0.625);
    // Text above the line (where the style puts it) has the line run under it.
    const above = dimensionLayout(
      { ...d, textMidpoint: { x: 20, y: 1.875 } },
      style({ tad: 1, toh: false }),
    )!;
    expect(Math.max(...above.lines.flat().map((p) => p.x))).toBeCloseTo(20 + above.text!.width / 2);
  });

  it("does not lay out angular and ordinate dimensions", () => {
    const p = load("generated/dimensions.dxf");
    for (const d of dims(p).filter((d) => d.dimType === 2 || d.dimType === 5)) {
      expect(dimensionLayout(d, dimStyleOf(p.document, d))).toBeNull();
    }
  });
});
