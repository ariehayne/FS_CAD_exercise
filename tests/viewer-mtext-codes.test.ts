// MTEXT inline codes in the viewer fork: what the parser makes of them, that
// none shows as raw text in any test file, and how the formatting is drawn.

import { describe, expect, it } from "vitest";
import { parseDxf } from "@cad/dxf-core";
import { MTextFormatParser } from "dxf-viewer/src/MTextFormatParser.js";
import { TextRenderer } from "dxf-viewer/src/TextRenderer.js";
import { listFixtures, readFixture } from "./helpers/fixtures";
import { fontFetchers } from "./helpers/fonts";

interface Item {
  type: number;
  content?: Item[] | string;
  [key: string]: unknown;
}

const T = {
  TEXT: 0,
  SCOPE: 1,
  PARAGRAPH: 2,
  COLOR: 5,
  HEIGHT: 8,
  WIDTH: 9,
  OBLIQUE: 10,
  TRACKING: 11,
  FONT: 12,
};

function parse(text: string): Item[] {
  const p = new MTextFormatParser();
  p.Parse(text);
  return p.GetContent() as Item[];
}

/** The text items, scopes flattened. */
function texts(items: Item[]): string[] {
  return items.flatMap((i) =>
    i.type === T.TEXT
      ? [i.content as string]
      : i.type === T.SCOPE
        ? texts(i.content as Item[])
        : [],
  );
}

describe("MTEXT codes: parser", () => {
  it("reads height, absolute and relative", () => {
    expect(parse("\\H2.5;a")[0]).toEqual({ type: T.HEIGHT, value: 2.5, relative: false });
    expect(parse("{\\H2x;a}")[0]!.content).toEqual([
      { type: T.HEIGHT, value: 2, relative: true },
      { type: T.TEXT, content: "a" },
    ]);
  });

  it("reads bold and italic from \\f, and nothing from \\F", () => {
    expect(parse("\\fArial|b1|i0|c177|p34;a")[0]).toEqual({
      type: T.FONT,
      family: "Arial",
      bold: true,
      italic: false,
    });
    expect(parse("\\fArial|b0|i1;a")[0]).toMatchObject({ bold: false, italic: true });
    expect(parse("\\Ftxt.shx;a")[0]).toMatchObject({ family: "txt.shx", bold: false });
  });

  it("reads width, obliquing and tracking", () => {
    expect(parse("\\W0.8;\\Q15;\\T1.5;a").slice(0, 3)).toEqual([
      { type: T.WIDTH, value: 0.8, relative: false },
      { type: T.OBLIQUE, value: 15 },
      { type: T.TRACKING, value: 1.5, relative: false },
    ]);
  });

  it("resets the color for ByLayer and ByBlock", () => {
    const colors = parse("\\C1;a\\C256;b\\C0;c").filter((i) => i.type === T.COLOR);
    expect(colors.map((c) => c.color)).toEqual([0xff0000, null, null]);
    expect(parse("\\c255;a")[0]).toEqual({ type: T.COLOR, color: 255 });
  });

  it("hides unknown codes that have an argument, keeps a lone backslash", () => {
    expect(texts(parse("before \\Z5;after"))).toEqual(["before ", "after"]);
    expect(texts(parse("a \\Kfoo;b"))).toEqual(["a ", "foo;b"]); // \K is strike-through on
    expect(texts(parse("path C:\\Zeta end")).join("")).toBe("path C:\\Zeta end");
  });
});

describe("MTEXT codes: no code shows as text", () => {
  // A backslash, a letter, then an argument ending in ";": a format code.
  const CODE = /\\[A-Za-z][^\s\\{};]*;/;
  for (const name of listFixtures()) {
    it(name, () => {
      const { document: doc } = parseDxf(new Uint8Array(readFixture(name)));
      for (const e of doc.entities) {
        if (e.type !== "MTEXT") continue;
        for (const t of texts(parse(e.text))) expect(t, `${e.handle}: ${e.text}`).not.toMatch(CODE);
      }
    });
  }
});

describe("MTEXT codes: drawn", () => {
  async function render(text: string) {
    const r = new TextRenderer(fontFetchers());
    await r.FetchFonts(text);
    const glyphs = [];
    for (const e of r.RenderMText({
      formattedText: parse(text),
      position: { x: 0, y: 0 },
      fontSize: 1,
      color: 0,
    })) {
      const ys = e.vertices.map((v) => v.y);
      const xs = e.vertices.map((v) => v.x);
      glyphs.push({
        height: Math.max(...ys) - Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        vertices: e.vertices.length,
        color: (e as unknown as { color: number }).color,
      });
    }
    return glyphs;
  }

  it("draws \\H text larger, and only inside its scope", async () => {
    const [plain, big, after] = await render("H{\\H2x;H}H");
    expect(big!.height / plain!.height).toBeCloseTo(2, 5);
    expect(after!.height).toBeCloseTo(plain!.height, 5);
  });

  it("draws bold glyphs twice, italic slanted, \\W narrower", async () => {
    const [plain, bold, italic, narrow] = await render("l{\\fArial|b1;l}{\\fArial|i1;l}{\\W0.5;H}");
    expect(bold!.vertices).toBe(plain!.vertices * 2);
    expect(italic!.width).toBeGreaterThan(plain!.width);
    const [H] = await render("H");
    expect(narrow!.width / H!.width).toBeCloseTo(0.5, 5);
  });

  it("keeps a color to its scope; ByLayer goes back to the entity's", async () => {
    const glyphs = await render("a{\\C1;b}c\\C3;d\\C256;e");
    expect(glyphs.map((g) => g.color)).toEqual([0, 0xff0000, 0, 0x00ff00, 0]);
  });

  it("makes a line with larger characters taller", async () => {
    const r = new TextRenderer(fontFetchers());
    await r.FetchFonts("ab");
    const box = (text: string) => {
      let corners: { x: number; y: number }[] = [];
      // Rendering calls onBox; the glyphs themselves are not needed.
      Array.from(
        r.RenderMText({
          formattedText: parse(text),
          position: { x: 0, y: 0 },
          fontSize: 1,
          color: 0,
          onBox: (c: { x: number; y: number }[]) => (corners = c),
        }),
      );
      return Math.max(...corners.map((c) => c.y)) - Math.min(...corners.map((c) => c.y));
    };
    expect(box("a\\Pb")).toBeCloseTo(2 * (5 / 3), 5);
    expect(box("a\\P{\\H3x;b}")).toBeCloseTo(4 * (5 / 3), 5);
  });
});

describe("MTEXT codes: format changes and word layout", () => {
  async function xs(text: string, width: number | null = null) {
    const r = new TextRenderer(fontFetchers());
    await r.FetchFonts(text.replace(/\\[^;]*;|[{}]/g, ""));
    const out: { x: number; y: number }[] = [];
    for (const e of r.RenderMText({
      formattedText: parse(text),
      position: { x: 0, y: 0 },
      fontSize: 1,
      width,
      color: 0,
    })) {
      out.push({
        x: Math.min(...e.vertices.map((v) => v.x)),
        y: Math.max(...e.vertices.map((v) => v.y)),
      });
    }
    return out;
  }

  it("keeps the space before a format change", async () => {
    const [, plain] = await xs("A B");
    for (const text of ["A {\\C1;B}", "A \\C1;B", "A \\fArial|b0;B", "A {\\H1x;B}"]) {
      const [, formatted] = await xs(text);
      expect(formatted!.x, text).toBeCloseTo(plain!.x, 6);
    }
  });

  it("does not break a line inside a word split by a format change", async () => {
    // Narrow: one word per line. "bbbbcccc" is one word.
    const glyphs = await xs("aaaa bbbb{\\C1;cccc}", 5);
    // Glyph tops differ by letter; lines are 5/3 apart.
    const line = (g: { y: number }) => Math.round(g.y / (5 / 3));
    expect(new Set(glyphs.map(line)).size).toBe(2);
    expect(line(glyphs[4]!)).toBe(line(glyphs[11]!)); // first b, last c
  });

  it("puts justified spacing between words only", async () => {
    const [a, b] = await xs("\\pqd;a{\\C1;b} cd\\Pend", 6);
    const [a0, b0] = await xs("ab");
    expect(b!.x - a!.x).toBeCloseTo(b0!.x - a0!.x, 6);
  });
});
