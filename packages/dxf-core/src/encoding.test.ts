import { describe, expect, it } from "vitest";
import {
  ASCII_ESCAPED,
  decodeUnicodeEscapes,
  getCodec,
  textEncodingFor,
  writeEncodingFor,
} from "./encoding";

describe("textEncodingFor", () => {
  it("is UTF-8 for R2007 and later, whatever $DWGCODEPAGE says", () => {
    expect(textEncodingFor("AC1021", "ANSI_1252")).toBe("utf-8");
    expect(textEncodingFor("AC1032", "ANSI_1255")).toBe("utf-8");
  });

  it("uses $DWGCODEPAGE before R2007", () => {
    expect(textEncodingFor("AC1015", "ANSI_1255")).toBe("windows-1255");
    expect(textEncodingFor("AC1015", "ansi_1251")).toBe("windows-1251");
    expect(textEncodingFor("AC1009", "ANSI_932")).toBe("shift_jis");
  });

  it("falls back to windows-1252 when the code page is missing or unknown", () => {
    expect(textEncodingFor(undefined, undefined)).toBe("windows-1252");
    expect(textEncodingFor("AC1015", "DOS437")).toBe("windows-1252");
  });
});

describe("writeEncodingFor", () => {
  it("writes UTF-8 into R2007+ files that name a code page", () => {
    expect(writeEncodingFor("AC1032", "ANSI_1252")).toBe("utf-8");
  });

  it("writes ASCII + \\U+XXXX into R2007+ files without $DWGCODEPAGE", () => {
    expect(writeEncodingFor("AC1021", undefined)).toBe(ASCII_ESCAPED);
    const c = getCodec(ASCII_ESCAPED);
    expect(String.fromCharCode(...c.encode("שלום A⌀"))).toBe(
      "\\U+05E9\\U+05DC\\U+05D5\\U+05DD A\\U+2300",
    );
  });

  it("writes the code page into older files", () => {
    expect(writeEncodingFor("AC1015", "ANSI_1255")).toBe("windows-1255");
  });
});

describe("codecs", () => {
  it("UTF-8 round-trips Hebrew, Arabic, CJK and emoji", () => {
    const c = getCodec("utf-8");
    const s = "קומה 3 – طابق 3 – 第3层 🚀";
    expect(c.decode(c.encode(s))).toBe(s);
  });

  it("cp1255 encodes Hebrew as single bytes and decodes it back", () => {
    const c = getCodec("windows-1255");
    const bytes = c.encode("שלום 3");
    expect(Array.from(bytes)).toEqual([0xf9, 0xec, 0xe5, 0xed, 0x20, 0x33]);
    expect(c.decode(bytes)).toBe("שלום 3");
  });

  it("escapes characters the code page lacks as \\U+XXXX, never \\xNN", () => {
    const c = getCodec("windows-1255");
    const ascii = (b: Uint8Array) => String.fromCharCode(...b);
    expect(ascii(c.encode("Ø⌀"))).toBe("\\U+00D8\\U+2300");
    expect(ascii(c.encode("🚀"))).toBe("\\U+D83D\\U+DE80");
  });

  it("CJK code pages keep ASCII and escape the rest", () => {
    const c = getCodec("shift_jis");
    expect(String.fromCharCode(...c.encode("A日"))).toBe("A\\U+65E5");
  });
});

describe("decodeUnicodeEscapes", () => {
  it("decodes \\U+XXXX in either hex case and leaves other backslash codes alone", () => {
    expect(decodeUnicodeEscapes("\\U+2300" + "50 \\U+05e9")).toBe("⌀50 ש");
    expect(decodeUnicodeEscapes("\\P line \\H2x; ^J")).toBe("\\P line \\H2x; ^J");
  });

  it("round-trips with the encoder's escapes", () => {
    const c = getCodec("windows-1255");
    const s = "קוטר ⌀50 Ø";
    expect(decodeUnicodeEscapes(c.decode(c.encode(s)))).toBe(s);
  });
});

describe("\\U+ escapes are exact inverses on read and write", () => {
  it("does not decode an escape whose backslash is itself escaped (MTEXT \\\\)", () => {
    expect(decodeUnicodeEscapes("C:\\\\U+0041dir")).toBe("C:\\\\U+0041dir");
    expect(decodeUnicodeEscapes("\\\\\\U+05D0")).toBe("\\\\א"); // escaped backslash, then an escape
    expect(decodeUnicodeEscapes("\\U+005C\\U+05D0")).toBe("\\א");
  });

  it("writes a literal \\U+XXXX typed by the user so it reads back literally", () => {
    const c = getCodec("utf-8");
    const s = "path\\U+05D0";
    expect(new TextDecoder().decode(c.encode(s))).toBe("path\\U+005CU+05D0");
    expect(decodeUnicodeEscapes(new TextDecoder().decode(c.encode(s)))).toBe(s);
  });

  it("escapes a backslash before an escaped character so the escape still decodes", () => {
    const c = getCodec(ASCII_ESCAPED);
    const raw = String.fromCharCode(...c.encode("\\ש"));
    expect(raw).toBe("\\U+005C\\U+05E9");
    expect(decodeUnicodeEscapes(raw)).toBe("\\ש");
  });

  it("round-trips random strings of awkward characters in every kind of codec", () => {
    // Whole pieces, so complete \\U+XXXX sequences actually occur.
    const alphabet = ["\\", "U+05D0", "U+005C", "\\U+0041", "U+", "א", "a", " ", "🚀", "^", "⌀"];
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const name of ["utf-8", ASCII_ESCAPED, "windows-1255", "shift_jis"]) {
      const c = getCodec(name);
      for (let n = 0; n < 2000; n++) {
        let s = "";
        const len = Math.floor(rnd() * 14);
        for (let i = 0; i < len; i++) s += alphabet[Math.floor(rnd() * alphabet.length)];
        expect(decodeUnicodeEscapes(c.decode(c.encode(s))), `${name}: ${JSON.stringify(s)}`).toBe(
          s,
        );
      }
    }
  });
});
