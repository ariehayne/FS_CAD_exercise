// Access to the DXF test files and to the expectations recorded by
// scripts/check_fixtures.py (ezdxf's view of each file).
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const FIXTURES_DIR = fileURLToPath(new URL("../../fixtures/", import.meta.url));
const EXPECTED_DIR = join(FIXTURES_DIR, "expected");

export interface ExpectedEntity {
  handle: string;
  type: string;
  layer: string;
  /** ezdxf DXF attributes the file sets (points as [x, y]); MTEXT text is all chunks joined. */
  props: Record<string, number | string | [number, number]>;
}

export interface Expected {
  file: string;
  sha256: string;
  size: number;
  lineEnding: "LF" | "CRLF" | "MIXED";
  readable: boolean;
  /** Which ezdxf reader produced this: the full document, or the streaming fallback. */
  reader?: "ezdxf" | "iterdxf";
  error?: string;
  dxfversion?: string;
  /** How text is actually stored: "utf-8" for R2007+ files, else the code page. */
  encoding?: string;
  /** Raw $DWGCODEPAGE header value, e.g. "ANSI_1255". */
  dwgCodepage?: string;
  modelspaceCounts?: Record<string, number>;
  /** Supported entity types in model space, in file order. */
  entities?: ExpectedEntity[];
  /** Absent when reader is "iterdxf". */
  layers?: { name: string; lineweight: number; linetype: string }[];
  styles?: { name: string; font: string }[];
}

function walk(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const rel = prefix ? `${prefix}/${d.name}` : d.name;
    if (d.isDirectory())
      return d.name === "expected" && !prefix ? [] : walk(join(dir, d.name), rel);
    return d.name.toLowerCase().endsWith(".dxf") ? [rel] : [];
  });
}

/** All test files, as paths relative to fixtures/, e.g. "external/qcad/bracket.dxf". */
export function listFixtures(): string[] {
  return walk(FIXTURES_DIR).sort();
}

export function readFixture(name: string): Buffer {
  return readFileSync(join(FIXTURES_DIR, name));
}

export function loadExpected(name: string): Expected {
  const json = join(EXPECTED_DIR, name.replace(/\.dxf$/i, ".json"));
  return JSON.parse(readFileSync(json, "utf8")) as Expected;
}

/** Fixture names that have an expectation file (to catch orphans). */
export function listExpected(): string[] {
  return readdirSync(EXPECTED_DIR, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".json"))
    .map((d) => relative(EXPECTED_DIR, join(d.parentPath, d.name)).split(sep).join("/"))
    .map((rel) => rel.replace(/\.json$/, ".dxf"))
    .sort();
}
