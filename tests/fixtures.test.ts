// Guards for the test data itself. Later tests (round-trip, handles) rely on
// these files being byte-exact and on the expectations being complete.
import { createHash } from "node:crypto";
import iconv from "iconv-lite";
import { describe, expect, it } from "vitest";
import { listExpected, listFixtures, loadExpected, readFixture } from "./helpers/fixtures";

const fixtures = listFixtures();

describe("test files", () => {
  it("has the external and generated sets", () => {
    expect(fixtures.filter((f) => f.startsWith("external/")).length).toBeGreaterThanOrEqual(29);
    expect(fixtures.filter((f) => f.startsWith("generated/")).length).toBeGreaterThanOrEqual(7);
  });

  it("every test file has an expectation file, and no expectation is orphaned", () => {
    expect(listExpected()).toEqual(fixtures);
  });

  describe.each(fixtures)("%s", (name) => {
    const raw = readFixture(name);
    const expected = loadExpected(name);

    it("bytes are unchanged since the expectation was recorded", () => {
      expect(raw.length).toBe(expected.size);
      expect(createHash("sha256").update(raw).digest("hex")).toBe(expected.sha256);
    });

    it("handles of supported entities are unique", () => {
      const handles = (expected.entities ?? []).map((e) => e.handle);
      expect(new Set(handles).size).toBe(handles.length);
    });
  });

  it("only the deliberately broken file is unreadable by ezdxf", () => {
    const unreadable = fixtures.filter((f) => !loadExpected(f).readable);
    expect(unreadable).toEqual(["generated/edge_cases.dxf"]);
  });

  it("records UTF-8 for R2007+ files and the code page for older ones", () => {
    for (const f of fixtures) {
      const e = loadExpected(f);
      if (e.reader !== "ezdxf" || !e.dxfversion) continue;
      if (e.dxfversion >= "AC1021") expect(e.encoding, f).toBe("utf-8");
      else expect(e.encoding, f).not.toBe("utf-8");
    }
    expect(loadExpected("generated/hebrew_r2000_cp1255.dxf").encoding).toBe("cp1255");
  });

  it("covers both CRLF and LF line endings", () => {
    const endings = new Set(fixtures.map((f) => loadExpected(f).lineEnding));
    expect(endings).toEqual(new Set(["LF", "CRLF"]));
  });
});

describe("generated Hebrew and mixed-language files", () => {
  const utf8 = (name: string) => readFixture(`generated/${name}`).toString("utf8");

  it("store Hebrew, mixed with numbers and Latin, as UTF-8 in both TEXT and MTEXT", () => {
    const expected = loadExpected("generated/hebrew_mixed.dxf");
    const types = new Set(expected.entities!.map((e) => e.type));
    expect(types).toEqual(new Set(["LINE", "TEXT", "MTEXT"]));
    // Each sample appears twice: once in a TEXT, once in an MTEXT.
    expect(utf8("hebrew_mixed.dxf").split("קומה 3 – Level 3").length - 1).toBe(2);
  });

  it("mix Hebrew, Arabic, Latin and CJK on one line", () => {
    expect(utf8("multilang_mixed.dxf")).toContain("קומה 3 – طابق 3 – Level 3 – 第3层");
  });

  it("keep the R2000 Hebrew file in the cp1255 code page, not UTF-8", () => {
    const raw = readFixture("generated/hebrew_r2000_cp1255.dxf");
    expect(raw.toString("latin1")).toContain("ANSI_1255");
    expect(raw.includes(iconv.encode("שלום עולם", "cp1255"))).toBe(true);
    expect(raw.includes(Buffer.from("שלום", "utf8"))).toBe(false);
    // Characters missing from cp1255 use real DXF escapes, never Python's \xNN.
    expect(raw.includes(Buffer.from("%%c50 "))).toBe(true);
    expect(raw.includes(Buffer.from("\\U+230050"))).toBe(true);
    expect(raw.includes(Buffer.from("\\x"))).toBe(false);
  });

  it("include standard MTEXT codes and codes that do not exist", () => {
    const s = utf8("hebrew_mtext_format.dxf");
    expect(s).toContain("{\\fArial|b1|i1|c177|p34;מודגש ונטוי}");
    expect(s).toContain("\\Q15;");
    expect(s).toContain("לפני \\Z5;אחרי \\Kfoo;סוף 123");
  });

  it("damage edge_cases.dxf in every documented way", () => {
    const s = utf8("edge_cases.dxf");
    expect(s.startsWith("999\n")).toBe(true);
    expect(s).toContain("\nnot-a-number\n");
    expect(s).toContain(" 40\n-2.5\n");
    expect(s).toContain(" 40\n0.0\n");
    expect(s).toContain("999\ncomment between entities\n  0\nARC\n");
    expect(s).toContain("\nMY_CUSTOM_ENTITY\n");
    expect(s).toMatch(/\n0 {2}\nLINE\n5 {2}\n/); // right-padded group codes
    expect(s).toMatch(/\n {2}0\nLINE\n330\n/); // LINE with its handle removed
  });
});
