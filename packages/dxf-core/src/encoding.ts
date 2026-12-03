// Text encodings in DXF.
//
// - R2007 and later ($ACADVER >= AC1021): the file is always UTF-8.
// - Older files: text is in the Windows code page named by $DWGCODEPAGE,
//   e.g. ANSI_1255 for Hebrew. A character the code page cannot hold is
//   written as the escape \U+XXXX (exactly four hex digits).
//
// Parsed text has \U+XXXX escapes decoded (same as ezdxf). Caret notation
// (^J, ^I, ...) and MTEXT formatting codes are left as they are; they belong
// to rendering, not parsing.

export interface TextCodec {
  /** WHATWG encoding label, e.g. "utf-8" or "windows-1255". */
  readonly name: string;
  decode(bytes: Uint8Array): string;
  /** Encodes text; characters the encoding cannot hold become \U+XXXX. */
  encode(text: string): Uint8Array;
}

/** Map $DWGCODEPAGE values to WHATWG encoding labels (TextDecoder names). */
const CODEPAGES: Record<string, string> = {
  ANSI_874: "windows-874",
  ANSI_932: "shift_jis",
  ANSI_936: "gbk",
  ANSI_949: "euc-kr",
  ANSI_950: "big5",
  ANSI_1250: "windows-1250",
  ANSI_1251: "windows-1251",
  ANSI_1252: "windows-1252",
  ANSI_1253: "windows-1253",
  ANSI_1254: "windows-1254",
  ANSI_1255: "windows-1255",
  ANSI_1256: "windows-1256",
  ANSI_1257: "windows-1257",
  ANSI_1258: "windows-1258",
  UTF8: "utf-8",
  "UTF-8": "utf-8",
};

const SINGLE_BYTE = /^windows-/;

/**
 * Codec for writing text that every reader decodes the same way: ASCII as is,
 * everything else as \U+XXXX. Used for R2007+ files that do not say
 * $DWGCODEPAGE: the format says they are UTF-8, but some readers (ezdxf among
 * them) then fall back to cp1252 and would garble UTF-8 bytes.
 */
export const ASCII_ESCAPED = "x-dxf-ascii-escaped";

/** Which encoding to write new text in, given the header values. */
export function writeEncodingFor(
  acadver: string | undefined,
  dwgCodepage: string | undefined,
): string {
  const read = textEncodingFor(acadver, dwgCodepage);
  return read === "utf-8" && !dwgCodepage?.trim() ? ASCII_ESCAPED : read;
}

/** Which encoding the file's text uses, from its header values. */
/** True when $DWGCODEPAGE names a code page this library knows (or is empty). */
export function isKnownCodepage(dwgCodepage: string | undefined): boolean {
  const key = (dwgCodepage ?? "").trim().toUpperCase();
  return key === "" || key in CODEPAGES;
}

export function textEncodingFor(
  acadver: string | undefined,
  dwgCodepage: string | undefined,
): string {
  if (acadver && acadver >= "AC1021") return "utf-8";
  return CODEPAGES[(dwgCodepage ?? "").trim().toUpperCase()] ?? "windows-1252";
}

const codecs = new Map<string, TextCodec>();

export function getCodec(name: string): TextCodec {
  let codec = codecs.get(name);
  if (!codec) {
    codec =
      name === "utf-8"
        ? utf8Codec()
        : name === ASCII_ESCAPED
          ? asciiEscapedCodec()
          : codepageCodec(name);
    codecs.set(name, codec);
  }
  return codec;
}

function utf8Codec(): TextCodec {
  const decoder = new TextDecoder("utf-8");
  const encoder = new TextEncoder();
  return {
    name: "utf-8",
    decode: (bytes) => decoder.decode(bytes),
    encode: (text) => encoder.encode(escapeForDxf(text, () => true)),
  };
}

function asciiEscapedCodec(): TextCodec {
  const decoder = new TextDecoder("utf-8");
  return {
    name: ASCII_ESCAPED,
    decode: (bytes) => decoder.decode(bytes),
    encode(text) {
      const s = escapeForDxf(text, (ch) => ch.charCodeAt(0) < 0x80);
      return Uint8Array.from(s, (c) => c.charCodeAt(0));
    },
  };
}

function codepageCodec(name: string): TextCodec {
  const decoder = new TextDecoder(name);
  // Reverse table for single-byte code pages: decode every byte once.
  // Multi-byte code pages (CJK) get only ASCII; everything else is escaped.
  const toByte = new Map<string, number>();
  if (SINGLE_BYTE.test(name)) {
    for (let b = 0; b < 256; b++) {
      const ch = decoder.decode(new Uint8Array([b]));
      if (ch !== "�" && !toByte.has(ch)) toByte.set(ch, b);
    }
  } else {
    for (let b = 0; b < 128; b++) toByte.set(String.fromCharCode(b), b);
  }
  return {
    name,
    decode: (bytes) => decoder.decode(bytes),
    encode(text) {
      const s = escapeForDxf(text, (ch) => toByte.has(ch));
      return Uint8Array.from(s, (ch) => toByte.get(ch)!);
    },
  };
}

/** \U+XXXX for one character; astral characters (emoji) become a surrogate pair of escapes. */
function escapeChar(ch: string): string {
  let s = "";
  for (let i = 0; i < ch.length; i++) {
    s += "\\U+" + ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return s;
}

/**
 * \U+XXXX, but only where the backslash is not itself escaped: an even
 * number of backslashes (0, 2, ...) must come before it. In MTEXT "\\\\" is a
 * literal backslash, so "\\\\U+0041" is text, not an escape.
 */
const UNICODE_ESCAPE = /(?<!\\)((?:\\\\)*)\\U\+([0-9A-Fa-f]{4})/g;

/** Replace \U+XXXX escapes with the characters they stand for. */
export function decodeUnicodeEscapes(s: string): string {
  if (!s.includes("\\U+")) return s;
  return s.replace(
    UNICODE_ESCAPE,
    (_, slashes: string, hex: string) => slashes + String.fromCharCode(parseInt(hex, 16)),
  );
}

/**
 * The exact inverse of decodeUnicodeEscapes for text we write: characters
 * the encoding cannot hold become \U+XXXX, and so does any backslash that
 * would otherwise make a reader decode or miss an escape:
 * - a literal "\U+XXXX" typed by the user gets its backslash written as \U+005C;
 * - an escape right after an odd run of backslashes would not be decoded, so
 *   the last backslash of that run is escaped too.
 */
export function escapeForDxf(text: string, canEncode: (ch: string) => boolean): string {
  const chars = Array.from(text);
  let out = "";
  let run = 0; // literal backslashes at the end of `out`
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const looksLikeEscape =
      ch === "\\" && /^U\+[0-9A-Fa-f]{4}/.test(chars.slice(i + 1, i + 7).join(""));
    if (!canEncode(ch) || looksLikeEscape) {
      if (run % 2 === 1) out = out.slice(0, -1) + "\\U+005C";
      out += escapeChar(ch);
      run = 0;
    } else {
      out += ch;
      run = ch === "\\" ? run + 1 : 0;
    }
  }
  return out;
}
