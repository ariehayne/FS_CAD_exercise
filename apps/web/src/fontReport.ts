// Which fonts a drawing asks for. None of them is available in the browser
// (TrueType files are on the author's machine, SHX fonts are AutoCAD's), so
// all text is drawn with the bundled fonts; the page lists what was replaced.

import type { DxfDocumentJson } from "@cad/dxf-core";

export interface FontUse {
  /** As the drawing names it: a font file ("arial.ttf", "txt.shx") or an MTEXT \f family. */
  font: string;
  /** Text styles that use it; empty for a font only MTEXT codes name. */
  styles: string[];
  /** Whether a text entity uses it (through its style or an MTEXT \f code). */
  used: boolean;
}

/** The fonts the drawing names, used ones first, each once (case-insensitively). */
export function fontReport(doc: DxfDocumentJson): FontUse[] {
  const byKey = new Map<string, FontUse>();
  const entry = (font: string) => {
    const key = font.toLowerCase();
    let use = byKey.get(key);
    if (!use) {
      use = { font, styles: [], used: false };
      byKey.set(key, use);
    }
    return use;
  };
  const fontOfStyle = new Map<string, FontUse>();
  for (const s of doc.styles) {
    // The family name says more than a file name, when the style has one.
    const font = (s.family || s.font).trim();
    if (!font) continue;
    const use = entry(font);
    use.styles.push(s.name);
    fontOfStyle.set(s.name.toLowerCase(), use);
  }
  for (const e of doc.entities) {
    if (e.type !== "TEXT" && e.type !== "MTEXT") continue;
    const use = fontOfStyle.get(e.style.toLowerCase());
    if (use) use.used = true;
    if (e.type === "MTEXT") {
      for (const m of e.text.matchAll(/\\[fF]([^|;\\]+)[|;]/g)) entry(m[1]!.trim()).used = true;
    }
  }
  return [...byKey.values()].sort((a, b) => Number(b.used) - Number(a.used));
}
