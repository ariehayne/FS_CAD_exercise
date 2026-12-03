// Splits a DXF file into (group code, value) pairs and remembers the exact
// byte range of every pair. The writer later replaces only the byte ranges of
// values that changed, which is what makes a byte-for-byte round-trip possible.
//
// Values are decoded here as Latin-1 (one char per byte), which is fast and
// lossless; the document layer re-decodes non-ASCII values once it knows the
// file's real encoding from the header.

export interface DxfWarning {
  /** 1-based line number in the file, when known. */
  line?: number;
  handle?: string;
  message: string;
}

export interface Token {
  /** Group code, e.g. 0, 8, 10. */
  code: number;
  /** Value line without its line ending (Latin-1 until re-decoded). */
  value: string;
  /** 1-based line number of the group code line. */
  line: number;
  /** Byte offset where the group code line starts. */
  start: number;
  /** Byte offset where the value line starts. */
  valueStart: number;
  /** Byte offset where the value ends (before its line ending). */
  valueEnd: number;
  /** Byte offset just after the value line's line ending. */
  end: number;
}

export interface TokenizeResult {
  tokens: Token[];
  warnings: DxfWarning[];
  /** The line ending most lines use; new lines are written with it. */
  eol: "\n" | "\r\n";
}

const LF = 0x0a;
const CR = 0x0d;

/** Decode a byte range as Latin-1: one char per byte, never fails. */
export function latin1(bytes: Uint8Array, start: number, end: number): string {
  let s = "";
  for (let i = start; i < end; i += 8192) {
    s += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, end)));
  }
  return s;
}

const BINARY_SENTINEL = "AutoCAD Binary DXF";

export function tokenize(bytes: Uint8Array): TokenizeResult {
  const tokens: Token[] = [];
  const warnings: DxfWarning[] = [];

  if (latin1(bytes, 0, Math.min(bytes.length, BINARY_SENTINEL.length)) === BINARY_SENTINEL) {
    warnings.push({ line: 1, message: "Binary DXF is not supported; only ASCII DXF can be read" });
    return { tokens, warnings, eol: "\n" };
  }

  let pos = 0;
  let lineNo = 0;
  let crlf = 0;
  let lf = 0;
  let counted = 0;
  // A UTF-8 byte order mark belongs to the first token's bytes but not to its code.
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;

  /** Reads one line; returns [contentStart, contentEnd, nextLineStart] or null at EOF. */
  const readLine = (): [number, number, number] | null => {
    if (pos >= bytes.length) return null;
    const start = pos;
    let i = pos;
    while (i < bytes.length && bytes[i] !== LF) i++;
    let contentEnd = i;
    if (i < bytes.length) {
      const isCrlf = i > start && bytes[i - 1] === CR;
      if (isCrlf) contentEnd = i - 1;
      // Count each line once, even if resync() re-reads it.
      if (i >= counted) {
        if (isCrlf) crlf++;
        else lf++;
        counted = i + 1;
      }
      i++; // past the LF
    }
    pos = i;
    lineNo++;
    return [start, contentEnd, i];
  };

  for (;;) {
    const codeLine = readLine();
    if (!codeLine) break;
    const codeText = latin1(bytes, codeLine[0] === 0 ? bom : codeLine[0], codeLine[1]).trim();
    const codeLineNo = lineNo;

    if (!/^-?\d+$/.test(codeText)) {
      if (codeText === "" && pos >= bytes.length) break; // blank line at the very end
      warnings.push({
        line: codeLineNo,
        message: `Expected a group code, found "${codeText.slice(0, 40)}"; skipping to the next "0" line`,
      });
      resync();
      continue;
    }

    const valueLine = readLine();
    if (!valueLine) {
      warnings.push({ line: codeLineNo, message: `Group code ${codeText} has no value line` });
      break;
    }
    tokens.push({
      code: Number(codeText),
      value: latin1(bytes, valueLine[0], valueLine[1]),
      line: codeLineNo,
      start: codeLine[0],
      valueStart: valueLine[0],
      valueEnd: valueLine[1],
      end: valueLine[2],
    });
  }

  /** Skip lines until the next line that is exactly a "0" group code. */
  function resync() {
    for (;;) {
      const save = pos;
      const saveLine = lineNo;
      const l = readLine();
      if (!l) return;
      if (latin1(bytes, l[0], l[1]).trim() === "0") {
        pos = save; // let the main loop read it as a code line
        lineNo = saveLine;
        return;
      }
    }
  }

  return { tokens, warnings, eol: crlf > lf ? "\r\n" : "\n" };
}
