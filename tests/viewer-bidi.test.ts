// Right-to-left text in the viewer fork: the order characters are drawn in,
// mirrored brackets, Arabic letter forms, and MTEXT lines laid out in bidi
// order after line breaking.

import { describe, expect, it } from "vitest";
import { HasRtl, ParagraphDirection, ReorderLine, VisualText } from "dxf-viewer/src/Bidi.js";
import { ShapeArabic } from "dxf-viewer/src/ArabicShaping.js";
import { MTextFormatParser } from "dxf-viewer/src/MTextFormatParser.js";
import { TextRenderer } from "dxf-viewer/src/TextRenderer.js";
import { fontFetchers } from "./helpers/fonts";

describe("VisualText", () => {
  it("leaves left-to-right text alone", () => {
    expect(VisualText("abc 123 (x)")).toBe("abc 123 (x)");
  });

  it("reverses Hebrew, keeping numbers and Latin left to right", () => {
    expect(VisualText("שלום")).toBe("םולש");
    expect(VisualText("קומה 3 – Level 3")).toBe("Level 3 – 3 המוק");
    // A number after Hebrew goes with it, also in a left-to-right paragraph, as in browsers.
    expect(VisualText("Level 3 – קומה 3")).toBe("Level 3 – 3 המוק");
    expect(VisualText("Level 3 – קומה")).toBe("Level 3 – המוק");
  });

  it("mirrors brackets in right-to-left runs", () => {
    expect(VisualText("(שלום)")).toBe("(םולש)");
    expect(VisualText("שלום (abc)")).toBe("(abc) םולש");
  });

  it("keeps characters outside the BMP whole", () => {
    expect(VisualText("שלום 😀")).toBe("😀 םולש");
    // Not taken for left-to-right text when it comes first.
    expect(VisualText("😀שלום")).toBe("םולש😀");
    expect(ParagraphDirection("🚀 שלום")).toBe("rtl");
  });

  it("shapes Arabic before reordering", () => {
    // seen (initial), lam-alef (final ligature), meem (isolated), drawn right to left.
    expect(VisualText("سلام")).toBe("ﻡﻼﺳ");
  });
});

describe("ShapeArabic", () => {
  it("picks each letter's form from its neighbours", () => {
    // beh: initial, medial, final; alef only joins the letter before it.
    expect(ShapeArabic("ببب")).toBe("ﺑﺒﺐ");
    expect(ShapeArabic("باب")).toBe("ﺑﺎﺏ");
  });

  it("joins across marks", () => {
    expect(ShapeArabic("بَب")).toBe("ﺑَﺐ");
  });

  it("leaves other text unchanged", () => {
    expect(ShapeArabic("abc שלום")).toBe("abc שלום");
  });
});

describe("ReorderLine", () => {
  it("gives the draw order of items and the mirrored ones", () => {
    expect(ReorderLine(["a", "b", " ", "ש", "ל"], "ltr").order).toEqual([0, 1, 2, 4, 3]);
    const r = ReorderLine(["(", "ש", ")"], "rtl");
    expect(r.order).toEqual([2, 1, 0]);
    expect(r.mirrored).toEqual(
      new Map([
        [0, ")"],
        [2, "("],
      ]),
    );
  });

  it("uses the paragraph's direction, not the line's", () => {
    // A line of a right-to-left paragraph that starts with Latin.
    expect(ReorderLine(["a", " ", "ש"], "rtl").order).toEqual([2, 1, 0]);
    expect(ReorderLine(["a", " ", "ש"], "ltr").order).toEqual([0, 1, 2]);
  });

  it("treats tabs and stacks as items", () => {
    expect(ReorderLine(["ש", "\t", "ל"], "rtl").order).toEqual([2, 1, 0]);
    expect(ReorderLine(["ש", "￼", "ל"], "rtl").order).toEqual([2, 1, 0]);
  });
});

describe("HasRtl / ParagraphDirection", () => {
  it("follows the first strong character", () => {
    expect(HasRtl("abc")).toBe(false);
    expect(HasRtl("a ש")).toBe(true);
    expect(ParagraphDirection("123 שלום abc")).toBe("rtl");
    expect(ParagraphDirection("abc שלום")).toBe("ltr");
  });
});

describe("MTEXT layout in bidi order", () => {
  async function renderer(text: string) {
    const r = new TextRenderer(fontFetchers());
    await r.FetchFonts(text);
    return r;
  }

  /** Glyph meshes as rendered: index count (identifies the glyph) and left edge. */
  async function glyphs(text: string, width: number | null = null) {
    const r = await renderer(text);
    const parser = new MTextFormatParser();
    parser.Parse(text);
    const out = [];
    for (const e of r.RenderMText({
      formattedText: parser.GetContent(),
      position: { x: 0, y: 0 },
      fontSize: 1,
      width,
      color: 0,
    })) {
      const xs = e.vertices.map((v: { x: number }) => v.x);
      const ys = e.vertices.map((v: { y: number }) => v.y);
      out.push({ indices: e.indices.length, x: Math.min(...xs), y: Math.max(...ys) });
    }
    return { r, out };
  }

  const indexCount = (r: TextRenderer, chars: string) =>
    Array.from(chars, (c) => r._GetCharShape(c)!.indices.length);

  it("draws a mixed line left to right in visual order", async () => {
    const { r, out } = await glyphs("שלום abc");
    // Visual: "abc םולש"
    expect(out.map((g) => g.indices)).toEqual(indexCount(r, "abcםולש"));
    const xs = out.map((g) => g.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  });

  it("breaks lines in logical order, then reorders each line", async () => {
    // Narrow enough for one word per line: the first word read is on the top line.
    const { r, out } = await glyphs("אב גד", 0.5);
    const top = Math.max(...out.map((g) => g.y));
    const firstLine = out.filter((g) => g.y > top - 0.5);
    expect(firstLine.map((g) => g.indices)).toEqual(indexCount(r, "בא"));
  });
});
