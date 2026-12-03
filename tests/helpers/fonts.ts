// The web app's bundled fonts (apps/web/src/fonts.ts), as font fetchers for
// building viewer scenes in Node. The list is read from that file, so tests use
// the same fonts in the same order as the app.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import opentype from "opentype.js";

const FONTS_TS = fileURLToPath(new URL("../../apps/web/src/fonts.ts", import.meta.url));
const require = createRequire(FONTS_TS);

/** Font file paths in the app's search order. */
export function fontFiles(): string[] {
  const source = readFileSync(FONTS_TS, "utf8");
  const files = new Map<string, string>();
  for (const m of source.matchAll(/^import (\w+) from "([^"]+)\?url";$/gm)) {
    files.set(m[1]!, require.resolve(m[2]!));
  }
  const list = /FONT_URLS = \[([^\]]*)\]/.exec(source)![1]!;
  return list
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name) => files.get(name)!);
}

const cache = new Map<string, unknown>();

/** Fetchers as DxfScene.Build takes them; each font is parsed once per test run. */
export function fontFetchers(): (() => Promise<unknown>)[] {
  return fontFiles().map((file) => async () => {
    if (!cache.has(file)) {
      const b = readFileSync(file);
      cache.set(file, opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
    }
    return cache.get(file);
  });
}
