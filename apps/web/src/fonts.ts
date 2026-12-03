// Fonts the viewer draws text with, bundled so that text shows the same on
// every machine. The viewer looks for each character in these in order and
// loads a font only when a character needs it. Drawings name their own fonts
// (Arial, SHX fonts, ...); those are not available in the browser and are all
// drawn with these instead, which the page lists.
//
// WOFF, not WOFF2: the viewer parses fonts with opentype.js, which reads WOFF.

import latin from "@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url";
import latinExt from "@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff?url";
import greek from "@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff?url";
import cyrillic from "@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?url";
import cyrillicExt from "@fontsource/noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff?url";
import vietnamese from "@fontsource/noto-sans/files/noto-sans-vietnamese-400-normal.woff?url";
import hebrew from "@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff?url";
import arabic from "@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff?url";
// The diameter sign (%%c) and other math symbols.
import math from "@fontsource/noto-sans-math/files/noto-sans-math-latin-400-normal.woff?url";

/** In the order they are searched; Hebrew early, as drawings here often use it. */
export const FONT_URLS = [
  latin,
  hebrew,
  latinExt,
  arabic,
  greek,
  cyrillic,
  cyrillicExt,
  vietnamese,
  math,
];

/** Shown where the page lists the fonts used instead of the drawing's own. */
export const FONT_NAME = "Noto Sans";
