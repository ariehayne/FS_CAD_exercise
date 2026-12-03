import { describe, expect, it } from "vitest";
import { listFixtures, readFixture } from "../../../tests/helpers/fixtures";
import { latin1, tokenize } from "./tokenizer";

const enc = (s: string) => new TextEncoder().encode(s);

describe("tokenize", () => {
  it("reads code/value pairs with line numbers and byte ranges", () => {
    const bytes = enc("  0\nSECTION\n  2\nENTITIES\n");
    const { tokens, warnings, eol } = tokenize(bytes);
    expect(warnings).toEqual([]);
    expect(eol).toBe("\n");
    expect(tokens.map((t) => [t.code, t.value, t.line])).toEqual([
      [0, "SECTION", 1],
      [2, "ENTITIES", 3],
    ]);
    expect(tokens[1]).toMatchObject({ start: 12, valueStart: 16, valueEnd: 24, end: 25 });
  });

  it("strips CRLF from values and reports CRLF as the line ending", () => {
    const { tokens, eol } = tokenize(enc("0\r\nLINE\r\n8\r\nWalls\r\n"));
    expect(tokens.map((t) => t.value)).toEqual(["LINE", "Walls"]);
    expect(tokens[0]).toMatchObject({ valueEnd: 7, end: 9 });
    expect(eol).toBe("\r\n");
  });

  it("accepts padded group codes and keeps spaces inside values", () => {
    const { tokens } = tokenize(enc("0  \nTEXT\n  1\n  two spaces \n"));
    expect(tokens.map((t) => [t.code, t.value])).toEqual([
      [0, "TEXT"],
      [1, "  two spaces "],
    ]);
  });

  it("handles a file without a final newline", () => {
    const bytes = enc("0\nEOF");
    const { tokens } = tokenize(bytes);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatchObject({ code: 0, value: "EOF", end: bytes.length });
  });

  it("skips a UTF-8 byte order mark", () => {
    const { tokens, warnings } = tokenize(enc("﻿0\nSECTION\n"));
    expect(warnings).toEqual([]);
    expect(tokens[0]).toMatchObject({ code: 0, value: "SECTION", start: 0 });
  });

  it("recovers from a broken group code at the next 0 line, with a warning", () => {
    const { tokens, warnings } = tokenize(enc("0\nLINE\nxx\n10\n5.0\n0\nCIRCLE\n"));
    expect(tokens.map((t) => t.value)).toEqual(["LINE", "CIRCLE"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ line: 3 });
  });

  it("warns about a group code without a value", () => {
    const { tokens, warnings } = tokenize(enc("0\nEOF\n999\n"));
    expect(tokens).toHaveLength(1);
    expect(warnings[0]!.message).toContain("no value");
  });

  it("refuses binary DXF with a warning instead of garbage", () => {
    const { tokens, warnings } = tokenize(enc("AutoCAD Binary DXF\r\n\x1a\0..."));
    expect(tokens).toEqual([]);
    expect(warnings[0]!.message).toContain("Binary DXF");
  });

  it("decodes Latin-1 one byte per char, including 0x80-0x9F", () => {
    expect(latin1(new Uint8Array([0x41, 0x80, 0x9f, 0xff]), 0, 4)).toBe("A\x80\x9f\xff");
  });
});

describe("tokenize on every test file", () => {
  describe.each(listFixtures())("%s", (name) => {
    const bytes = new Uint8Array(readFixture(name));
    const { tokens, warnings } = tokenize(bytes);

    // Every test file is pair-aligned (edge_cases.dxf damages values, not codes),
    // so tokens must tile the whole file with no warning.
    it("tokens cover the whole file without gaps", () => {
      expect(warnings).toEqual([]);
      expect(tokens[0]!.start).toBe(0);
      for (let i = 1; i < tokens.length; i++) expect(tokens[i]!.start).toBe(tokens[i - 1]!.end);
      expect(tokens.at(-1)!.end).toBe(bytes.length);
    });

    it("ends with 0/EOF", () => {
      expect(tokens.at(-1)).toMatchObject({ code: 0, value: "EOF" });
    });

    it("each value is exactly its byte range", () => {
      for (const t of tokens) expect(t.value).toBe(latin1(bytes, t.valueStart, t.valueEnd));
    });
  });
});
