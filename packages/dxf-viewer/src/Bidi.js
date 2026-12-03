/* [cad fork] Right-to-left text (Hebrew, Arabic) mixed with left-to-right text and numbers.
 *
 * Text is stored in logical order, the order it is typed and read, and glyphs are laid out left to
 * right. The Unicode Bidirectional Algorithm (bidi-js) gives the order to draw the characters of
 * each line in. A paragraph's direction is that of its first strong character, so "קומה 3 – Level 3"
 * reads right to left and "Level 3 – קומה 3" left to right. In right-to-left runs, characters
 * with a mirrored form are drawn mirrored: "(" closes a parenthesis there.
 */

import bidiFactory from "bidi-js"
import {ShapeArabic} from "./ArabicShaping.js"

const bidi = bidiFactory()

/** Right-to-left scripts: Hebrew, Arabic, Syriac, Thaana, NKo and their presentation forms. */
const RTL_RE = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/

/** @returns {boolean} Whether the text has right-to-left characters, so needs reordering. */
export function HasRtl(text) {
    return RTL_RE.test(text)
}

/** bidi-js classifies UTF-16 units, so a character outside the BMP would count as two
 * left-to-right ones. It stands in as one neutral object character instead: that is what such
 * characters (emoji, symbols, rare ideographs) mostly are.
 */
function Proxy(items) {
    return items.map(c => c.length > 1 ? "\ufffc" : c).join("")
}

/** @returns {"ltr"|"rtl"} Direction of a paragraph, from its first strong character. */
export function ParagraphDirection(text) {
    if (!HasRtl(text)) {
        return "ltr"
    }
    const levels = bidi.getEmbeddingLevels(Proxy(Array.from(text)))
    return (levels.paragraphs[0]?.level ?? 0) & 1 ? "rtl" : "ltr"
}

/** A single line of text, Arabic shaped, in the order to draw it from left to right.
 * @param {string} text Logical order.
 * @returns {string}
 */
export function VisualText(text) {
    text = ShapeArabic(text)
    if (!HasRtl(text)) {
        return text
    }
    const chars = Array.from(text)
    const {order, mirrored} = ReorderLine(chars, ParagraphDirection(text))
    return order.map(i => mirrored.get(i) ?? chars[i]).join("")
}

/** Draw order of a line made of items: characters, or stand-ins for a tab ("\t") or a stacked
 * fraction ("\ufffc", an object).
 * @param {string[]} items Logical order; each is one character (code point).
 * @param {"ltr"|"rtl"} direction Direction of the paragraph the line belongs to.
 * @returns {{order: number[], mirrored: Map<number, string>}} Item indices from left to right,
 *  and the mirrored character to draw for an item, by index.
 */
export function ReorderLine(items, direction) {
    /* One UTF-16 unit per item, so units and items have the same indices. */
    const text = Proxy(items)
    const levels = bidi.getEmbeddingLevels(text, direction)
    const order = bidi.getReorderedIndices(text, levels)
    const mirrored = new Map()
    items.forEach((item, i) => {
        if (levels.levels[i] & 1) {
            const m = bidi.getMirroredCharacter(text[i])
            if (m) {
                mirrored.set(i, m)
            }
        }
    })
    return {order, mirrored}
}
