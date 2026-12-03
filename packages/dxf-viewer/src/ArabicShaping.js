/* [cad fork] Arabic letters take a different form depending on whether they join the letters
 * around them. Glyphs are drawn here per character, with no OpenType shaping, so each letter is
 * replaced by its Unicode presentation form (isolated, final, initial or medial), and lam followed
 * by alef by their ligature. Fonts with Arabic support have glyphs for these forms.
 *
 * Covers the basic Arabic letters (U+0621-U+064A). Others, such as the Persian and Urdu
 * additions, are left in their isolated form. Works on logical order, before bidi reordering.
 */

/** Letter -> [isolated, final, initial, medial]; two forms for letters joining on one side only. */
const FORMS = new Map([
    [0x0621, [0xFE80]],
    [0x0622, [0xFE81, 0xFE82]],
    [0x0623, [0xFE83, 0xFE84]],
    [0x0624, [0xFE85, 0xFE86]],
    [0x0625, [0xFE87, 0xFE88]],
    [0x0626, [0xFE89, 0xFE8A, 0xFE8B, 0xFE8C]],
    [0x0627, [0xFE8D, 0xFE8E]],
    [0x0628, [0xFE8F, 0xFE90, 0xFE91, 0xFE92]],
    [0x0629, [0xFE93, 0xFE94]],
    [0x062A, [0xFE95, 0xFE96, 0xFE97, 0xFE98]],
    [0x062B, [0xFE99, 0xFE9A, 0xFE9B, 0xFE9C]],
    [0x062C, [0xFE9D, 0xFE9E, 0xFE9F, 0xFEA0]],
    [0x062D, [0xFEA1, 0xFEA2, 0xFEA3, 0xFEA4]],
    [0x062E, [0xFEA5, 0xFEA6, 0xFEA7, 0xFEA8]],
    [0x062F, [0xFEA9, 0xFEAA]],
    [0x0630, [0xFEAB, 0xFEAC]],
    [0x0631, [0xFEAD, 0xFEAE]],
    [0x0632, [0xFEAF, 0xFEB0]],
    [0x0633, [0xFEB1, 0xFEB2, 0xFEB3, 0xFEB4]],
    [0x0634, [0xFEB5, 0xFEB6, 0xFEB7, 0xFEB8]],
    [0x0635, [0xFEB9, 0xFEBA, 0xFEBB, 0xFEBC]],
    [0x0636, [0xFEBD, 0xFEBE, 0xFEBF, 0xFEC0]],
    [0x0637, [0xFEC1, 0xFEC2, 0xFEC3, 0xFEC4]],
    [0x0638, [0xFEC5, 0xFEC6, 0xFEC7, 0xFEC8]],
    [0x0639, [0xFEC9, 0xFECA, 0xFECB, 0xFECC]],
    [0x063A, [0xFECD, 0xFECE, 0xFECF, 0xFED0]],
    [0x0641, [0xFED1, 0xFED2, 0xFED3, 0xFED4]],
    [0x0642, [0xFED5, 0xFED6, 0xFED7, 0xFED8]],
    [0x0643, [0xFED9, 0xFEDA, 0xFEDB, 0xFEDC]],
    [0x0644, [0xFEDD, 0xFEDE, 0xFEDF, 0xFEE0]],
    [0x0645, [0xFEE1, 0xFEE2, 0xFEE3, 0xFEE4]],
    [0x0646, [0xFEE5, 0xFEE6, 0xFEE7, 0xFEE8]],
    [0x0647, [0xFEE9, 0xFEEA, 0xFEEB, 0xFEEC]],
    [0x0648, [0xFEED, 0xFEEE]],
    [0x0649, [0xFEEF, 0xFEF0]],
    [0x064A, [0xFEF1, 0xFEF2, 0xFEF3, 0xFEF4]]
])

/** Alef after lam -> [isolated, final] lam-alef ligature. */
const LAM_ALEF = new Map([
    [0x0622, [0xFEF5, 0xFEF6]],
    [0x0623, [0xFEF7, 0xFEF8]],
    [0x0625, [0xFEF9, 0xFEFA]],
    [0x0627, [0xFEFB, 0xFEFC]]
])

const LAM = 0x0644
const TATWEEL = 0x0640

/** Marks (harakat) sit on a letter and do not break its joining. */
function IsTransparent(c) {
    return (c >= 0x064B && c <= 0x065F) || c === 0x0670
}

/** Whether the letter joins the one after it (logically): dual-joining letters and tatweel. */
function JoinsNext(c) {
    return c === TATWEEL || FORMS.get(c)?.length === 4
}

/** Whether the letter joins the one before it. */
function JoinsPrevious(c) {
    return c === TATWEEL || (FORMS.get(c)?.length ?? 0) >= 2
}

/**
 * @param {string} text Logical order.
 * @returns {string} The text with Arabic letters in their contextual forms; unchanged if it has
 *  none.
 */
export function ShapeArabic(text) {
    if (!/[\u0621-\u064a]/.test(text)) {
        return text
    }
    const codes = Array.from(text, c => c.codePointAt(0))
    /* Neighbouring letter, skipping marks; undefined at either end. */
    const Neighbour = (i, step) => {
        for (let j = i + step; j >= 0 && j < codes.length; j += step) {
            if (!IsTransparent(codes[j])) {
                return codes[j]
            }
        }
        return undefined
    }
    let result = ""
    for (let i = 0; i < codes.length; i++) {
        const c = codes[i]
        const forms = FORMS.get(c)
        if (!forms) {
            result += String.fromCodePoint(c)
            continue
        }
        const prev = Neighbour(i, -1)
        const joinedBefore = prev !== undefined && JoinsNext(prev) && JoinsPrevious(c)
        if (c === LAM && LAM_ALEF.has(codes[i + 1])) {
            result += String.fromCodePoint(LAM_ALEF.get(codes[i + 1])[joinedBefore ? 1 : 0])
            i++
            continue
        }
        const next = Neighbour(i, 1)
        const joinedAfter = next !== undefined && JoinsNext(c) && JoinsPrevious(next)
        let form = 0
        if (joinedBefore && joinedAfter) {
            form = 3
        } else if (joinedBefore) {
            form = 1
        } else if (joinedAfter) {
            form = 2
        }
        result += String.fromCodePoint(forms[form])
    }
    return result
}
