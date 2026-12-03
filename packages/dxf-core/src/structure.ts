// Turns the token list into the file's structure: header variables, sections,
// table entries and the records of the ENTITIES section. Every record keeps
// the token range it came from, so nothing is lost and the writer can splice.

import {
  decodeUnicodeEscapes,
  getCodec,
  isKnownCodepage,
  textEncodingFor,
  writeEncodingFor,
} from "./encoding";

/** Before R2007 (AC1021) text is in the $DWGCODEPAGE code page; from R2007 on it is UTF-8. */
const encodingFromCodepage = (acadver: string | undefined) => !acadver || acadver < "AC1021";
import { tokenize, type DxfWarning, type Token } from "./tokenizer";

/** A run of tokens starting at a 0-code record, e.g. one LINE or one LAYER. */
export interface RecordSpan {
  /** The record type: the value of its 0 code, e.g. "LINE". */
  type: string;
  /** Index of the record's 0-code token. */
  start: number;
  /** Index one past its last token. */
  end: number;
}

export interface EntityRecord extends RecordSpan {
  /** Handle from code 5, or a synthetic "L<line>" when missing or duplicated. */
  handle: string;
  /** False when `handle` is synthetic; it is never written to a saved file. */
  hasHandle: boolean;
  layer: string;
  /** 1-based line of the record's 0 code. */
  line: number;
}

export interface Section {
  name: string;
  /** Index of the "0 SECTION" token. */
  start: number;
  /** Index of the "0 ENDSEC" token (or tokens.length if it is missing). */
  end: number;
}

export interface DxfStructure {
  bytes: Uint8Array;
  tokens: Token[];
  eol: "\n" | "\r\n";
  /** WHATWG encoding label of the file's text. */
  encoding: string;
  /** Codec name for text written into this file (see writeEncodingFor). */
  writeEncoding: string;
  /** Header variables: name (with $) -> the value tokens that follow it. */
  header: Map<string, Token[]>;
  sections: Section[];
  /** Table name (LAYER, STYLE, ...) -> its entry records. */
  tables: Map<string, RecordSpan[]>;
  /** Model-space records of the ENTITIES section, in file order. */
  entities: EntityRecord[];
  warnings: DxfWarning[];
}

/** Synthetic handle for an entity whose file gives it none (or a duplicate). */
export const syntheticHandle = (line: number) => `L${line}`;

const NON_ASCII = /[\x80-\xff]/;

export function readStructure(bytes: Uint8Array): DxfStructure {
  const { tokens, warnings, eol } = tokenize(bytes);
  const sections = findSections(tokens, warnings);
  const header = readHeader(
    tokens,
    sections.find((s) => s.name === "HEADER"),
  );

  const acadver = header.get("$ACADVER")?.[0]?.value.trim();
  const codepage = header.get("$DWGCODEPAGE")?.[0]?.value.trim();
  if (encodingFromCodepage(acadver) && !isKnownCodepage(codepage)) {
    warnings.push({
      line: header.get("$DWGCODEPAGE")?.[0]?.line,
      message: `Unknown code page ${codepage}; non-ASCII text is read as windows-1252 and may look wrong`,
    });
  }
  const encoding = textEncodingFor(acadver, codepage);
  const writeEncoding = writeEncodingFor(acadver, codepage);
  decodeValues(bytes, tokens, encoding);

  const tables = readTables(
    tokens,
    sections.find((s) => s.name === "TABLES"),
  );
  const entitiesSection = sections.find((s) => s.name === "ENTITIES");
  if (!entitiesSection) warnings.push({ message: "The file has no ENTITIES section" });
  const entities = entitiesSection ? readEntities(tokens, entitiesSection, warnings) : [];

  return {
    bytes,
    tokens,
    eol,
    encoding,
    writeEncoding,
    header,
    sections,
    tables,
    entities,
    warnings,
  };
}

/** Re-decode values from their bytes now that the encoding is known. */
function decodeValues(bytes: Uint8Array, tokens: Token[], encoding: string) {
  const codec = getCodec(encoding);
  for (const t of tokens) {
    if (NON_ASCII.test(t.value)) t.value = codec.decode(bytes.subarray(t.valueStart, t.valueEnd));
    t.value = decodeUnicodeEscapes(t.value);
  }
}

function findSections(tokens: Token[], warnings: DxfWarning[]): Section[] {
  const sections: Section[] = [];
  let open: { name: string; start: number; line: number } | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.code !== 0) continue;
    if (t.value === "SECTION") {
      if (open) {
        warnings.push({ line: open.line, message: `Section ${open.name} has no ENDSEC` });
        sections.push({ name: open.name, start: open.start, end: i });
      }
      const nameToken = tokens[i + 1];
      const name = nameToken?.code === 2 ? nameToken.value.trim() : "";
      open = { name, start: i, line: t.line };
    } else if (t.value === "ENDSEC" && open) {
      sections.push({ name: open.name, start: open.start, end: i });
      open = null;
    } else if (t.value === "EOF") {
      break;
    }
  }
  if (open) {
    warnings.push({ line: open.line, message: `Section ${open.name} has no ENDSEC` });
    sections.push({ name: open.name, start: open.start, end: tokens.length });
  }
  return sections;
}

function readHeader(tokens: Token[], section: Section | undefined): Map<string, Token[]> {
  const header = new Map<string, Token[]>();
  if (!section) return header;
  let current: Token[] | null = null;
  for (let i = section.start + 2; i < section.end; i++) {
    const t = tokens[i]!;
    if (t.code === 9) {
      current = [];
      header.set(t.value.trim(), current);
    } else if (current) {
      current.push(t);
    }
  }
  return header;
}

/** Splits tokens [from, to) into records that each start at a 0 code. */
function records(tokens: Token[], from: number, to: number): RecordSpan[] {
  const out: RecordSpan[] = [];
  for (let i = from; i < to; i++) {
    if (tokens[i]!.code !== 0) continue;
    const last = out.at(-1);
    if (last) last.end = i;
    out.push({ type: tokens[i]!.value.trim(), start: i, end: to });
  }
  return out;
}

function readTables(tokens: Token[], section: Section | undefined): Map<string, RecordSpan[]> {
  const tables = new Map<string, RecordSpan[]>();
  if (!section) return tables;
  let current: RecordSpan[] | null = null;
  for (const r of records(tokens, section.start + 2, section.end)) {
    if (r.type === "TABLE") {
      const name = tokens[r.start + 1]?.code === 2 ? tokens[r.start + 1]!.value.trim() : "";
      current = [];
      tables.set(name, current);
    } else if (r.type === "ENDTAB") {
      current = null;
    } else if (current) {
      current.push(r);
    }
  }
  return tables;
}

/** Collects the record's own group codes, skipping app groups (102 {...}) and stopping at XDATA. */
export function scanEntity(
  tokens: Token[],
  record: RecordSpan,
): { codes: Map<number, number>; chunks: number[] } {
  const codes = new Map<number, number>();
  const chunks: number[] = [];
  for (let i = record.start + 1; i < record.end; i++) {
    const t = tokens[i]!;
    if (t.code === 102) {
      // "{ACAD_REACTORS" ... "}" : owner links, not entity data. Skip to the
      // closing "}"; if there is none, skip only this line.
      let close = i + 1;
      while (
        close < record.end &&
        !(tokens[close]!.code === 102 && tokens[close]!.value.trim() === "}")
      )
        close++;
      if (close < record.end) i = close;
      continue;
    }
    // 101: embedded object (R2018 MTEXT columns); 1000+: XDATA. Neither is entity data.
    if (t.code === 101 || t.code >= 1000) break;
    if (t.code === 3) chunks.push(i);
    if (!codes.has(t.code)) codes.set(t.code, i);
  }
  return { codes, chunks };
}

function readEntities(tokens: Token[], section: Section, warnings: DxfWarning[]): EntityRecord[] {
  const entities: EntityRecord[] = [];
  const seen = new Set<string>();
  const missing: number[] = [];
  for (const r of records(tokens, section.start + 2, section.end)) {
    const { codes } = scanEntity(tokens, r);
    const value = (code: number) => {
      const i = codes.get(code);
      return i === undefined ? undefined : tokens[i]!.value;
    };
    // Kept exactly as written, so the renderer (which reads the same file) agrees.
    const handle = value(5)?.trim();
    const layer = value(8) ?? "0";
    const paperSpace = value(67)?.trim() === "1";
    // Paper-space entities live in the same section; this tool shows model space only.
    if (paperSpace) continue;

    const line = tokens[r.start]!.line;
    let hasHandle = handle !== undefined && handle !== "";
    if (hasHandle && seen.has(handle!.toUpperCase())) {
      warnings.push({
        line,
        handle,
        message: `Duplicate handle ${handle} on ${r.type}; using ${syntheticHandle(line)}`,
      });
      hasHandle = false;
    } else if (!hasHandle) {
      missing.push(line);
    }
    if (hasHandle) seen.add(handle!.toUpperCase()); // handles are hex: 1a and 1A are the same
    entities.push({
      ...r,
      handle: hasHandle ? handle! : syntheticHandle(line),
      hasHandle,
      layer,
      line,
    });
  }
  // Old R12 files may have no handles at all; one warning instead of thousands.
  if (missing.length > 0) {
    warnings.push({
      line: missing[0],
      message: `${missing.length} entit${missing.length === 1 ? "y has" : "ies have"} no handle (code 5); using "L<line>" handles`,
    });
  }
  return entities;
}
