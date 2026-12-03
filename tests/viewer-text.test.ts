// Text in the viewer fork, drawn with the web app's bundled fonts: which
// characters no font has (listed in the page), and that text is drawn at all.

import { describe, expect, it } from "vitest";
import { distanceTo, parseDxf, type DxfEntity, type Vec2 } from "@cad/dxf-core";
import DxfParser from "dxf-viewer/src/parser/DxfParser.js";
import { DxfScene } from "dxf-viewer/src/DxfScene.js";
import { readFixture } from "./helpers/fixtures";
import { fontFetchers } from "./helpers/fonts";
import { TextRenderer } from "dxf-viewer/src/TextRenderer.js";

const quiet = async <T>(f: () => Promise<T>) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await f();
  } finally {
    Object.assign(console, { log, warn });
  }
};

async function build(name: string) {
  const bytes = readFixture(name);
  const { document: doc } = parseDxf(new Uint8Array(bytes));
  const dxf = new DxfParser().parseSync(new TextDecoder(doc.encoding).decode(bytes));
  const scene = new DxfScene({ sceneOptions: { suppressPaperSpace: true } });
  await quiet(() => scene.Build(dxf, fontFetchers()));
  return scene.scene;
}

describe("viewer text: bundled fonts", () => {
  it("has every character of the Hebrew test drawings", async () => {
    for (const name of ["generated/hebrew_mixed.dxf", "generated/hebrew_mtext_format.dxf"]) {
      const scene = await build(name);
      expect(scene.missingChars, name).toEqual([]);
      expect(scene.hasMissingChars, name).toBe(false);
      // Glyphs are triangles; there is no other geometry in these files' texts.
      expect(
        scene.batches.some((b) => b.key.geometryType === TRIANGLES),
        name,
      ).toBe(true);
    }
  });

  it("lists each character no font has, once, after the first one too", async () => {
    const scene = await build("generated/multilang_mixed.dxf");
    expect(scene.hasMissingChars).toBe(true);
    const missing = new Set(scene.missingChars);
    expect(missing.size).toBe(scene.missingChars.length);
    // Chinese, Japanese, Korean, emoji: not bundled.
    for (const c of ["你", "こ", "안", "🚀"]) expect(missing).toContain(c);
    // Hebrew, Arabic, Cyrillic, Greek and the symbols are.
    for (const c of ["ש", "س", "П", "Γ", "°", "±", "⌀"]) expect(missing).not.toContain(c);
  });
});

/** BatchingKey.GeometryType.INDEXED_TRIANGLES: each glyph is an indexed mesh. */
const TRIANGLES = 4;

/** Corners of each drawn text box, by source line. */
function boxes(textBoxes: number[][]) {
  return new Map(
    textBoxes.map(([line, ...c]) => [
      line!,
      [0, 2, 4, 6].map((i): Vec2 => ({ x: c[i]!, y: c[i + 1]! })),
    ]),
  );
}

const centre = (c: Vec2[]) => ({
  x: c.reduce((s, p) => s + p.x, 0) / c.length,
  y: c.reduce((s, p) => s + p.y, 0) / c.length,
});

describe("viewer text: where text is drawn", () => {
  it("records the box of every top-level TEXT and MTEXT", async () => {
    const name = "generated/hebrew_mixed.dxf";
    const { document: doc } = parseDxf(new Uint8Array(readFixture(name)));
    const drawn = boxes((await build(name)).textBoxes);
    const texts = doc.entities.filter((e) => e.type === "TEXT" || e.type === "MTEXT");
    expect(texts.length).toBeGreaterThan(0);
    for (const e of texts) expect(drawn.has(e.line), e.handle).toBe(true);
  });

  // dxf-core places its estimated box by the same alignment rules, so the
  // drawn box must sit on it: its centre inside the estimate, give or take a
  // text height (the estimate's width is only 0.6 h per character).
  for (const name of [
    "external/ezdxf/text_alignments.dxf",
    "external/ezdxf/text_oblique_rotate.dxf",
    "external/ezdxf/text_negative_extrusion.dxf",
  ]) {
    it(`agrees with dxf-core on alignment: ${name}`, async () => {
      const { document: doc } = parseDxf(new Uint8Array(readFixture(name)));
      const drawn = boxes((await build(name)).textBoxes);
      let checked = 0;
      for (const e of doc.entities) {
        if (e.type !== "TEXT" || !drawn.has(e.line)) continue;
        const box = drawn.get(e.line)!;
        const far = distanceTo(e as DxfEntity, centre(box));
        expect(far, `${e.handle} "${e.text}"`).toBeLessThanOrEqual(e.height);
        checked++;
      }
      expect(checked).toBeGreaterThan(10);
    });
  }
});

describe("viewer text: obliquing", () => {
  it("slants about the baseline, whatever the vertical alignment", async () => {
    const r = new TextRenderer(fontFetchers());
    await r.FetchFonts("H");
    const startOfBaseline = (vAlign: number) => {
      let corners: Vec2[] = [];
      Array.from(
        r.Render({
          text: "H",
          startPos: { x: 0, y: 0 },
          endPos: { x: 0, y: 0 },
          fontSize: 10,
          vAlign,
          obliqueAngle: 30,
          color: 0,
          onBox: (c: Vec2[]) => (corners = c),
        }),
      );
      return corners[0]!;
    };
    const baseline = startOfBaseline(0);
    for (const vAlign of [1, 2, 3]) expect(startOfBaseline(vAlign).x).toBeCloseTo(baseline.x, 6);
  });
});
