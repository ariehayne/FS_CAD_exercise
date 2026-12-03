import { describe, expect, it } from "vitest";
import { listFixtures, loadExpected, readFixture } from "../../../tests/helpers/fixtures";
import { parseDxf } from "./document";
import type { DxfEntity, TextEntity } from "./model";

const parse = (name: string) => parseDxf(new Uint8Array(readFixture(name))).document;

/** ezdxf attribute name -> our property name, per entity type. */
const NAMES: Record<string, Record<string, string>> = {
  LINE: { start: "start", end: "end" },
  CIRCLE: { center: "center", radius: "radius" },
  ARC: { center: "center", radius: "radius", start_angle: "startAngle", end_angle: "endAngle" },
  TEXT: {
    insert: "insert",
    align_point: "alignPoint",
    height: "height",
    rotation: "rotation",
    text: "text",
    style: "style",
    halign: "halign",
    valign: "valign",
    width: "widthFactor",
  },
  MTEXT: {
    insert: "insert",
    char_height: "height",
    width: "width",
    attachment_point: "attachment",
    style: "style",
    rotation: "rotation",
    text: "text",
  },
  DIMENSION: {
    dimtype: "flags",
    defpoint: "defPoint",
    text_midpoint: "textMidpoint",
    defpoint2: "defPoint2",
    defpoint3: "defPoint3",
    defpoint4: "defPoint4",
    text: "text",
    geometry: "block",
  },
};

/** Values ezdxf's auditor changes on load; we keep what the file says. */
const EZDXF_FIXED: Record<string, Record<string, { key: string; file: unknown; why: string }>> = {
  "external/ezdxf/valid_lineweights.dxf": {
    "33": {
      key: "lineweight",
      file: 10,
      why: "10 is not a valid lineweight; ezdxf rounds it to 13",
    },
  },
};

/** Table entries ezdxf creates when a file lacks them; they are not in the file. */
const EZDXF_CREATED = { layers: new Set(["0", "Defpoints"]), styles: new Set(["Standard"]) };

function expectSame(actual: unknown, expected: unknown, where: string) {
  if (Array.isArray(expected)) {
    const p = actual as { x: number; y: number };
    expect(p, where).toBeDefined();
    expect(p.x, where).toBeCloseTo(expected[0] as number, 9);
    expect(p.y, where).toBeCloseTo(expected[1] as number, 9);
  } else if (typeof expected === "number") {
    expect(actual, where).toBeCloseTo(expected, 9);
  } else {
    expect(actual, where).toBe(expected);
  }
}

describe("parseDxf matches ezdxf on every readable test file", () => {
  const readable = listFixtures().filter((f) => loadExpected(f).readable);
  it.each(readable)("%s: entity properties", (name) => {
    const ours = new Map(parse(name).entities.map((e) => [e.handle, e]));
    for (const exp of loadExpected(name).entities!) {
      const e = ours.get(exp.handle) as unknown as Record<string, unknown> | undefined;
      expect(e, `${exp.type} ${exp.handle} parsed`).toBeDefined();
      const names = { linetype: "linetype", lineweight: "lineweight", ...NAMES[exp.type] };
      for (const [key, value] of Object.entries(exp.props)) {
        const fixed = EZDXF_FIXED[name]?.[exp.handle];
        if (fixed?.key === key) {
          expect(e![key], fixed.why).toBe(fixed.file);
          continue;
        }
        const ourKey = names[key as keyof typeof names];
        expect(ourKey, `mapping for ${exp.type}.${key}`).toBeDefined();
        expectSame(e![ourKey!], value, `${exp.type} ${exp.handle} ${key}`);
      }
    }
  });

  it.each(readable.filter((f) => loadExpected(f).reader === "ezdxf"))(
    "%s: layers and styles",
    (name) => {
      const doc = parse(name);
      const exp = loadExpected(name);
      const ourLayers = new Set(doc.layers.map((l) => l.name));
      const ourStyles = new Set(doc.styles.map((s) => s.name));
      const theirLayers = exp.layers!.filter(
        (l) => ourLayers.has(l.name) || !EZDXF_CREATED.layers.has(l.name),
      );
      const theirStyles = exp.styles!.filter(
        (s) => ourStyles.has(s.name) || !EZDXF_CREATED.styles.has(s.name),
      );
      expect(doc.layers.map((l) => [l.name, l.lineweight, l.linetype])).toEqual(
        theirLayers.map((l) => [l.name, l.lineweight, l.linetype]),
      );
      expect(doc.styles.map((s) => [s.name, s.font])).toEqual(
        theirStyles.map((s) => [s.name, s.font]),
      );
    },
  );

  it.each(readable)("%s: no warnings except known ones", (name) => {
    const warnings = parse(name).warnings.map((w) => w.message);
    if (name === "external/ezdxf/text_negative_extrusion.dxf") {
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/^62 CIRCLE\/ARC\/TEXT\/DIMENSION entities use an extrusion/);
    } else if (name === "external/ezdxf/circle_radius_le_0.dxf") {
      expect(warnings).toHaveLength(2);
      for (const w of warnings) expect(w).toMatch(/radius .* is not positive/);
    } else {
      expect(warnings).toEqual([]);
    }
  });
});

describe("Hebrew and other scripts", () => {
  const texts = (name: string) =>
    parse(name)
      .entities.filter((e): e is TextEntity => e.type === "TEXT")
      .map((e) => e.text);

  it("reads mixed Hebrew/Latin/number text from TEXT and MTEXT", () => {
    const doc = parse("generated/hebrew_mixed.dxf");
    const both = doc.entities.filter((e) => "text" in e && e.text === "קומה 3 – Level 3");
    expect(both.map((e) => e.type)).toEqual(["TEXT", "MTEXT"]);
  });

  it("decodes the cp1255 R2000 file, including %%c and \\U+2300", () => {
    const doc = parse("generated/hebrew_r2000_cp1255.dxf");
    expect(doc.encoding).toBe("windows-1255");
    expect(texts("generated/hebrew_r2000_cp1255.dxf")).toEqual([
      "שלום עולם",
      "קומה 3 – Level 3",
      "שטח: 25.5 מ״ר",
      "%%c50 קוטר ⌀50",
    ]);
  });

  it("keeps MTEXT formatting codes raw for the renderer", () => {
    const m = parse("generated/hebrew_mtext_format.dxf").entities.filter((e) => e.type === "MTEXT");
    expect(m.map((e) => e.text)).toContain("לפני \\Z5;אחרי \\Kfoo;סוף 123");
  });

  it("reads four scripts on one line", () => {
    expect(texts("generated/multilang_mixed.dxf")).toContain("קומה 3 – طابق 3 – Level 3 – 第3层");
  });

  it("lists the styles that point at missing fonts", () => {
    const fonts = parse("generated/missing_font.dxf").styles.map((s) => s.font);
    expect(fonts).toEqual(
      expect.arrayContaining(["NoSuchFont-Regular.ttf", "missing_font.shx", "DavidMissing.ttf"]),
    );
  });
});

describe("edge_cases.dxf (ezdxf cannot read it at all)", () => {
  const doc = parse("generated/edge_cases.dxf");
  const byType = (t: DxfEntity["type"]) => doc.entities.filter((e) => e.type === t);

  it("reads what it can: both LINEs, two of three CIRCLEs, the ARC and the TEXT", () => {
    expect(doc.entities.map((e) => e.type)).toEqual([
      "LINE",
      "CIRCLE",
      "CIRCLE",
      "LINE",
      "ARC",
      "TEXT",
    ]);
    expect(byType("LINE").map((l) => l.type === "LINE" && l.end)).toEqual([
      { x: 50, y: 0 },
      { x: 50, y: 40 },
    ]);
  });

  it("lists what it could not read, with line numbers and handles", () => {
    const messages = doc.warnings.map((w) => w.message);
    expect(messages).toHaveLength(4);
    expect(messages[0]).toContain("1 entity has no handle");
    expect(
      messages.some((m) => /CIRCLE .* could not be read .*not a number: "not-a-number"/.test(m)),
    ).toBe(true);
    expect(messages.filter((m) => /radius (0|-2.5) is not positive/.test(m))).toHaveLength(2);
    for (const w of doc.warnings) expect(w.line).toBeGreaterThan(0);
  });

  it("counts unsupported types instead of failing on them", () => {
    expect(doc.skipped).toEqual({
      LWPOLYLINE: 1,
      SPLINE: 1,
      ELLIPSE: 1,
      POINT: 1,
      HATCH: 1,
      INSERT: 1,
      MY_CUSTOM_ENTITY: 1,
    });
  });
});

describe("parseDxf output", () => {
  it.each(listFixtures())("%s: each entity's line is where its record starts", (name) => {
    const { document, structure } = parseDxf(new Uint8Array(readFixture(name)));
    const records = new Map(structure.entities.map((r) => [r.handle, r]));
    for (const e of document.entities) {
      expect(e.line, e.handle).toBe(records.get(e.handle)!.line);
      expect(structure.tokens.find((t) => t.line === e.line)).toMatchObject({
        code: 0,
        value: e.type,
      });
    }
  });

  it("is plain JSON (no Maps, no token indices)", () => {
    const doc = parse("external/qcad/bracket.dxf");
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
    expect(doc).toMatchObject({ version: "AC1027", encoding: "utf-8" });
  });
});
