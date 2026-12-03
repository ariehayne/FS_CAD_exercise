// The page lists the fonts a drawing names, all drawn with the bundled ones.

import { describe, expect, it } from "vitest";
import { parseDxf, type DxfDocumentJson } from "@cad/dxf-core";
import { fontReport } from "../apps/web/src/fontReport";
import { readFixture } from "./helpers/fixtures";

const load = (name: string) => parseDxf(new Uint8Array(readFixture(name))).document;

describe("fontReport", () => {
  it("lists each font once, with its styles, used ones first", () => {
    const report = fontReport(load("generated/missing_font.dxf"));
    const used = report.filter((f) => f.used);
    expect(used.map((f) => f.font).sort()).toEqual(
      ["DavidMissing.ttf", "NoSuchFont-Regular.ttf", "arial.ttf", "missing_font.shx"].sort(),
    );
    expect(report.slice(0, used.length).every((f) => f.used)).toBe(true);
    // Two styles name arial.ttf; one of them has no text.
    expect(report.find((f) => f.font === "arial.ttf")!.styles).toEqual(["HEBREW", "OK_ARIAL"]);
    expect(report.find((f) => f.font === "txt")).toMatchObject({
      styles: ["Standard"],
      used: false,
    });
  });

  it("adds MTEXT \\f families, and prefers a style's family name to its file", () => {
    const doc = load("generated/missing_font.dxf");
    const mtext = doc.entities.find((e) => e.type === "MTEXT")!;
    const withCodes: DxfDocumentJson = {
      ...doc,
      styles: [{ name: "S", font: "david.ttf", bigFont: "", family: "David" }],
      entities: [{ ...mtext, style: "S", text: "{\\fDavid|b1;א} {\\fGisha|b0|i0;ב} \\Fsimplex;c" }],
    };
    expect(fontReport(withCodes)).toEqual([
      { font: "David", styles: ["S"], used: true },
      { font: "Gisha", styles: [], used: true },
      { font: "simplex", styles: [], used: true },
    ]);
  });
});
