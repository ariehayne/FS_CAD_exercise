import {Entity} from "./DxfScene.js"
import {ShapePath} from "three/src/extras/core/ShapePath.js"
import {ShapeUtils} from "three/src/extras/ShapeUtils.js"
import {Matrix3, Vector2} from "three"
import {MatrixRotateCW, MatrixScale, MatrixTranslate} from "./math/utils.js"
import {MTextFormatParser} from "./MTextFormatParser.js"
import {DefaultTextOptions} from "./TextRendererOptions.js"
import {ShapeArabic} from "./ArabicShaping.js"
import {HasRtl, ParagraphDirection, ReorderLine, VisualText} from "./Bidi.js"

/** Brings the typedef into scope for the type checker. jsdoc ignores the tag and still
 * renders the type by name.
 * @import {MTextFormatEntity} from "./MTextFormatParser.js"
 */

/** Regex for parsing special characters in text entities. */
const SPECIAL_CHARS_RE =
    /(?:%%([dpcou%]))|(?:\\U\+([0-9a-f]{4}))|(?:\\M\+([1-5][0-9a-f]{4}))/gi

/** TextDecoder labels for the code page selector digit of a "\M+" (MIF) escape. Indexed by the
 * digit itself.
 * //XXX Index 4 is Johab (code page 1361), which has no TextDecoder label, so such escapes are
 * left undecoded.
 */
const MIF_CODE_PAGES = [null, "shift_jis", "big5", "euc-kr", null, "gbk"]

/** Decoder per code page selector digit, created on first use. A null entry is a code page this
 * environment cannot decode.
 * @type {Map<number, ?TextDecoder>}
 */
const mifDecoders = new Map()

/**
 * @param {number} codePage Code page selector digit of a "\M+" escape.
 * @returns {?TextDecoder} Null if the code page cannot be decoded here.
 */
function GetMifDecoder(codePage) {
    if (mifDecoders.has(codePage)) {
        return mifDecoders.get(codePage)
    }
    const label = MIF_CODE_PAGES[codePage] ?? null
    let decoder = null
    if (label !== null) {
        try {
            /* Fatal mode so that an invalid byte pair is rejected instead of silently becoming
             * a replacement character.
             */
            decoder = new TextDecoder(label, {fatal: true})
        } catch {
            /* Environment without the legacy encodings compiled in. */
            console.warn(`Code page not supported for MIF encoded text: ${label}`)
        }
    }
    mifDecoders.set(codePage, decoder)
    return decoder
}

/**
 * Decode user data of a "\M+" (MIF) escape. Unlike "\U+", its four hex digits are a character code
 * in the legacy code page selected by the leading digit, not a unicode code point.
 * @param {string} data Five digits following "\M+".
 * @returns {?string} Decoded character, null if it cannot be decoded.
 */
function DecodeMifChar(data) {
    const code = parseInt(data.slice(1), 16)
    /* Single byte values are not code page specific. */
    if (code < 0x80) {
        return String.fromCharCode(code)
    }
    const decoder = GetMifDecoder(parseInt(data.charAt(0)))
    if (decoder === null) {
        return null
    }
    const bytes = code < 0x100 ? [code] : [code >> 8, code & 0xff]
    try {
        return decoder.decode(new Uint8Array(bytes))
    } catch {
        return null
    }
}

/**
 * Parse special characters in text entities and convert them to corresponding unicode
 * characters.
 * https://knowledge.autodesk.com/support/autocad/learn-explore/caas/CloudHelp/cloudhelp/2019/ENU/AutoCAD-Core/files/GUID-518E1A9D-398C-4A8A-AC32-2D85590CDBE1-htm.html
 * @param {string} text Raw string.
 * @returns {string} String with special characters replaced.
 */
export function ParseSpecialChars(text) {
    return text.replaceAll(SPECIAL_CHARS_RE, (match, p1, p2, p3) => {
        if (p1 !== undefined) {
            switch (p1.toLowerCase()) {
            case "d":
                return "\xb0"
            case "p":
                return "\xb1"
            case "c":
                return "\u2205"
            case "o":
                /* Toggles overscore mode on and off, not implemented. */
                return ""
            case "u":
                /* Toggles underscore mode on and off, not implemented. */
                return ""
            case "%":
                return "%"
            }
        } else if (p2 !== undefined) {
            const code = parseInt(p2, 16)
            if (isNaN(code)) {
                return match
            }
            return String.fromCharCode(code)
        } else if (p3 !== undefined) {
            /* Undecodable sequence is left as is, same as reference implementations do. */
            return DecodeMifChar(p3) ?? match
        }
        return match
    })
}

/**
 * Helper class for rendering text.
 * Currently it is just basic very simplified implementation for MVP. Further work should include:
 *  * Support DXF text styles and weight.
 *  * Bitmap fonts generation in texture atlas for more optimal rendering.
 */
export class TextRenderer {

    /**
     * @param {?Function[]} fontFetchers List of font fetchers. Fetcher should return promise with
     *  loaded font object (opentype.js). They are invoked only when necessary. Each glyph is being
     *  searched sequentially in each provided font.
     * @param {?{}} options See TextRenderer.DefaultOptions.
     */
    constructor(fontFetchers, options = null) {
        this.fontFetchers = fontFetchers
        this.fonts = []

        this.options = Object.create(TextRenderer.DefaultOptions)
        if (options) {
            Object.assign(this.options, options)
        }
        /* Indexed by character, value is CharShape. */
        this.shapes = new Map()
        this.stubShapeLoaded = false
        /* Shape to display if no glyph found in the specified fonts. May be null if fallback
         * character can not be rendered as well.
         */
        this.stubShape = null
        /* [cad fork] Characters which none of the fonts has, in the order they were met. */
        this.missingChars = new Set()
    }

    /** Fetch necessary fonts to render the provided text. Should be called for each string which
     * will be rendered later.
     * @param {string} text
     * @returns {Boolean} True if all characters can be rendered, false if none of the provided
     *  fonts contains glyphs for some of the specified text characters.
     */
    async FetchFonts(text) {
        if (!this.stubShapeLoaded) {
            this.stubShapeLoaded = true
            for (const char of Array.from(this.options.fallbackChar)) {
                if (await this.FetchFonts(char)) {
                    this.stubShape = this._CreateCharShape(char)
                    break
                }
            }
        }
        let charMissing = false
        /* [cad fork] Arabic is drawn with its contextual forms, which are other characters. */
        for (const char of ShapeArabic(text)) {
            if (char.codePointAt(0) < 0x20) {
                /* Control character. */
                continue
            }
            let found = false
            for (const font of this.fonts) {
                if (font.HasChar(char)) {
                    found = true
                    break
                }
            }
            if (found) {
                continue
            }
            if (!this.fontFetchers) {
                return false
            }
            while (this.fontFetchers.length > 0) {
                const fetcher = this.fontFetchers.shift()
                const font = await this._FetchFont(fetcher)
                this.fonts.push(font)
                if (font.HasChar(char)) {
                    found = true
                    break
                }
            }
            if (!found) {
                charMissing = true
                this.missingChars.add(char)
            }
        }
        return !charMissing
    }

    get canRender() {
        return this.fonts !== null && this.fonts.length > 0
    }

    /** Get width in model space units for a single line of text.
     * @param {string} text
     * @param {number} fontSize
     */
    GetLineWidth(text, fontSize) {
        const block = new TextBlock(fontSize)
        for (const char of VisualText(text)) {
            const shape = this._GetCharShape(char)
            if (!shape) {
                continue
            }
            block.PushChar(char, shape)
        }
        return block.GetCurrentPosition()
    }

    /**
     * @param {object} params
     * @param {string} params.text
     * @param {{x: number, y: number}} params.startPos
     * @param {?{x: number, y: number}} params.endPos TEXT group second alignment point.
     * @param {?number} params.rotation Rotation attribute, deg.
     * @param {?number} params.widthFactor Relative X scale factor (group 41)
     * @param {?number} params.hAlign Horizontal text justification type code (group 72)
     * @param {?number} params.vAlign Vertical text justification type code (group 73).
     * @param {number} params.color
     * @param {?string} params.layer
     * @param {number} params.fontSize Font size.
     * @param {?number} params.obliqueAngle [cad fork] Obliquing angle (group 51), deg.
     * @param {?number} params.generationFlags [cad fork] Group 71: 2 backward, 4 upside down.
     * @param {?function({x: number, y: number}[])} params.onBox [cad fork] Called with the box
     *  the text occupies: four corners, counter-clockwise from the start of the baseline.
     * @returns {Generator<Entity>} Rendering entities. Currently just indexed triangles for each
     *  glyph.
     */
    *Render({text, startPos, endPos, rotation = 0, widthFactor = 1, hAlign = 0, vAlign = 0,
             color, layer = null, fontSize, obliqueAngle = 0, generationFlags = 0,
             onBox = null}) {
        const block = new TextBlock(fontSize)
        /* [cad fork] Right-to-left text is drawn in bidi order. */
        for (const char of VisualText(text)) {
            const shape = this._GetCharShape(char)
            if (!shape) {
                continue
            }
            block.PushChar(char, shape)
        }
        yield* block.Render(startPos, endPos, rotation, widthFactor, hAlign, vAlign, color, layer,
                            {obliqueAngle, backward: (generationFlags & 2) !== 0,
                             upsideDown: (generationFlags & 4) !== 0, onBox})
    }

    /**
     * @param {object} params
     * @param {MTextFormatEntity[]} params.formattedText Parsed formatted text.
     * @param {{x: number, y: number}} params.position Insertion position.
     * @param {?number} params.fontSize If not specified, then it still may be defined by inline
     *  formatting codes, otherwise 1 is used as fall-back value.
     * @param {?Number} params.width Text block width, no wrapping if undefined.
     * @param {?Number} params.rotation Text block rotation in degrees.
     * @param {?{x: number, y: number}} params.direction Text block orientation defined as direction
     *  vector. Takes a precedence over rotation if both provided.
     * @param {?number} params.attachment Attachment point, one of MTextAttachment values. Anything
     *  else, absent included, is TOP_LEFT, which is what an MTEXT without group 71 means.
     * @param {?number} params.lineSpacing Line spacing ratio relative to default one (5/3 of font
     *  size).
     * @param {number} params.color
     * @param {?string} params.layer
     * @param {?function({x: number, y: number}[])} params.onBox [cad fork] Called with the text
     *  box: four corners, counter-clockwise from the bottom left.
     * @returns {Generator<Entity>} Rendering entities. Currently just indexed triangles for each
     *  glyph.
     */
    *RenderMText({formattedText, position, fontSize, width = null, rotation = 0, direction = null,
                 attachment, lineSpacing = 1, color, layer = null, onBox = null}) {
        if (!fontSize) {
            fontSize = 1
        }
        const box = new TextBox(fontSize, this._GetCharShape.bind(this))
        box.FeedText(formattedText)
        yield* box.Render(position, width, rotation, direction, attachment, lineSpacing, color,
                          layer, onBox)
    }

    /** @returns {CharShape} Shape for the specified character.
     * Each shape is indexed triangles mesh for font size 1. They should be further transformed as
     * needed.
     */
    _GetCharShape(char) {
        let shape = this.shapes.get(char)
        if (shape) {
            return shape
        }
        shape = this._CreateCharShape(char)
        this.shapes.set(char, shape)
        return shape
    }

    _CreateCharShape(char) {
        for (const font of this.fonts) {
            const path = font.GetCharPath(char)
            if (path) {
                return new CharShape(font, path, this.options)
            }
        }
        return this.stubShape
    }

    async _FetchFont(fontFetcher) {
        return new Font(await fontFetcher())
    }
}


/** See TextRendererOptions.js for why these live in a separate module. */
TextRenderer.DefaultOptions = DefaultTextOptions

/** @typedef {Object} CharPath
 * @property {number} advance
 * @property {?ShapePath} path
 * @property {{xMin: number, xMax: number, yMin: number, yMax: number}} bounds
 */

class CharShape {
    /**
     * @param {Font} font
     * @param {CharPath} glyph
     * @param {{}} options Renderer options.
     */
    constructor(font, glyph, options) {
        this.font = font
        this.advance = glyph.advance
        this.bounds = glyph.bounds
        if (glyph.path) {
            const shapes = glyph.path.toShapes(false)
            this.vertices = []
            this.indices = []
            for (const shape of shapes) {
                const shapePoints = shape.extractPoints(options.curveSubdivision)
                /* Ensure proper vertices winding.
                 *
                 * The hole loop is unreachable as things stand, and is kept as a guard rather
                 * than removed: toShapes(false) treats a contour as solid only when it is
                 * clockwise, so a shape that has holes is always clockwise and this branch is not
                 * entered. The two paths that do yield a counter-clockwise shape -- a single
                 * subpath, and the "no solid contours" fallback -- both produce no holes at all.
                 * Until that changed, the loop body read an undeclared `h` and would have thrown.
                 */
                if (!ShapeUtils.isClockWise(shapePoints.shape)) {
                    shapePoints.shape = shapePoints.shape.reverse()
                    for (const [h, hole] of shapePoints.holes.entries()) {
                        if (ShapeUtils.isClockWise(hole)) {
                            shapePoints.holes[h] = hole.reverse()
                        }
                    }
                }
                /* This call also removes duplicated end vertices. */
                const indices = ShapeUtils.triangulateShape(shapePoints.shape, shapePoints.holes)

                const _this = this
                const baseIdx = this.vertices.length

                function AddVertices(vertices) {
                    for (const v of vertices) {
                        _this.vertices.push(v)
                    }
                }

                AddVertices(shapePoints.shape)
                for (const hole of shapePoints.holes) {
                    AddVertices(hole)
                }
                for (const tuple of indices) {
                    for (const idx of tuple) {
                        this.indices.push(baseIdx + idx)
                    }
                }
            }

        } else {
            this.vertices = null
        }
    }

    /** Get vertices array transformed to the specified position and with the specified size.
     * @param {{x: number, y: number}} position
     * @param {number} size
     * @returns {Vector2[]}
     */
    GetVertices(position, size) {
        return this.vertices.map(v => v.clone().multiplyScalar(size).add(position))
    }
}

class Font {
    constructor(data) {
        this.data = data
        this.charMap = new Map()
        for (const glyph of Object.values(data.glyphs.glyphs)) {
            if (glyph.unicode === undefined) {
                continue
            }
            /* `unicode` is only the lowest of the code points mapped to the glyph, and fonts
             * share glyphs routinely: a CJK font gives an ideograph and its Kangxi radical one
             * glyph, and many fonts give space the same blank glyph as the control characters.
             */
            for (const unicode of glyph.unicodes) {
                this.charMap.set(String.fromCodePoint(unicode), glyph)
            }
        }
        /* Scale to transform the paths to size 1. */
        //XXX not really clear what is the resulting unit, check, review and comment it later
        // (100px?)
        this.scale = 100 / ((this.data.unitsPerEm || 2048) * 72)
        /* [cad fork] Descender line at size 1 (negative). */
        this.descender = (this.data.descender ?? 0) * this.scale
    }

    /**
     * @param {string} char Character code point as string.
     * @returns {Boolean} True if the font has glyphs for the specified character.
     */
    HasChar(char) {
        return this.charMap.has(char)
    }

    /**
     * @param {string} char Character code point as string.
     * @returns {?CharPath} Path is scaled to size 1. Null if no glyphs for the specified
     *  characters.
     */
    GetCharPath(char) {
        const glyph = this.charMap.get(char)
        if (!glyph) {
            return null
        }
        const scale = this.scale
        const path = new ShapePath()
        for (const cmd of glyph.path.commands) {
            switch (cmd.type) {

            case "M":
                path.moveTo(cmd.x * scale, cmd.y * scale)
                break

            case "L":
                path.lineTo(cmd.x * scale, cmd.y * scale)
                break

            case "Q":
                path.quadraticCurveTo(cmd.x1 * scale, cmd.y1 * scale,
                                      cmd.x * scale, cmd.y * scale)
                break

            case "C":
                path.bezierCurveTo(cmd.x1 * scale, cmd.y1 * scale,
                                   cmd.x2 * scale, cmd.y2 * scale,
                                   cmd.x * scale, cmd.y * scale)
                break
            }
        }
        return {advance: glyph.advanceWidth * scale, path,
                bounds: {xMin: glyph.xMin * scale, xMax: glyph.xMax * scale,
                         yMin: glyph.yMin * scale, yMax: glyph.yMax * scale}}
    }

    /**
     * @param {string} c1
     * @param {string} c2
     * @returns {number}
     */
    GetKerning(c1, c2) {
        const i1 = this.data.charToGlyphIndex(c1)
        if (i1 === 0) {
            return 0
        }
        const i2 = this.data.charToGlyphIndex(c2)
        if (i2 === 0) {
            return 0
        }
        return this.data.getKerningValue(i1, i2) * this.scale
    }
}

/** TEXT group attribute 72 values. */
export const HAlign = Object.freeze({
    LEFT: 0,
    CENTER: 1,
    RIGHT: 2,
    ALIGNED: 3,
    MIDDLE: 4,
    FIT: 5
})

/** TEXT group attribute 73 values. */
export const VAlign = Object.freeze({
    BASELINE: 0,
    BOTTOM: 1,
    MIDDLE: 2,
    TOP: 3
})

/** MTEXT group attribute 71 values. */
const MTextAttachment = Object.freeze({
    TOP_LEFT: 1,
    TOP_CENTER: 2,
    TOP_RIGHT: 3,
    MIDDLE_LEFT: 4,
    MIDDLE_CENTER: 5,
    MIDDLE_RIGHT: 6,
    BOTTOM_LEFT: 7,
    BOTTOM_CENTER: 8,
    BOTTOM_RIGHT: 9
})

/** Spacing of the default MTEXT tab stops, as a factor of the entity's initial character height:
 * they sit at 4, 8, 12, ... times it. A paragraph may name its own stops with the "t" argument of
 * a "\p" code, which suppresses these; that argument is not read yet.
 * See local/ezdxf/docs/source/dxfinternals/entities/mtext.rst.
 */
const DEFAULT_TAB_STOP_INTERVAL = 4

/** Code point ranges of scripts written without spaces between words. A line may be broken
 * between any two adjacent characters of such a script, which is the only way MTEXT with no
 * spaces in it ever wraps. Inclusive pairs, sorted by the lower bound.
 */
const UNSPACED_SCRIPT_RANGES = [
    /* Hangul jamo. */
    [0x1100, 0x11ff],
    /* CJK radicals and punctuation, kana, bopomofo, Hangul compatibility jamo, CJK strokes,
     * enclosed CJK letters, and the unified ideographs together with extension A.
     */
    [0x2e80, 0x9fff],
    /* Yi syllables and radicals. */
    [0xa000, 0xa4cf],
    /* Hangul jamo extended A, Hangul syllables, Hangul jamo extended B. */
    [0xa960, 0xd7fb],
    /* CJK compatibility ideographs. */
    [0xf900, 0xfaff],
    /* CJK compatibility forms and small form variants. */
    [0xfe10, 0xfe6f],
    /* Full-width forms, without the half-width latin and katakana blocks that follow them. */
    [0xff01, 0xff60],
    /* Full-width currency and other signs. */
    [0xffe0, 0xffe6],
    /* CJK unified ideographs extension B and everything after it. */
    [0x20000, 0x3ffff]
]

/** Characters which may not begin a line, so that trailing punctuation is not carried over to the
 * next one.
 */
const NO_BREAK_BEFORE = new Set(
    ",.;:!?%)]}\"'" +
    "\u3001\u3002\uff0c\uff0e\uff1b\uff1a\uff01\uff1f\uff05\uff09\uff3d\uff5d" +
    "\u3009\u300b\u300d\u300f\u3011\u3015\u3017\u3019\u301b\u301f\uff60" +
    "\u30fc\u301c\uff5e\u30fb\u2026\u2025\u3005\u3006\u201d\u2019")

/** Characters which may not end a line, so that opening punctuation is not left hanging at the end
 * of one.
 */
const NO_BREAK_AFTER = new Set(
    "([{$" +
    "\uff08\uff3b\uff5b\u3008\u300a\u300c\u300e\u3010\u3014\u3016\u3018\u301a" +
    "\u301d\uff5f\u201c\u2018\uffe5\uff04")

/**
 * @param {string} c Single character, possibly a surrogate pair.
 * @returns {boolean} True if the character belongs to a script written without word spacing.
 */
function IsUnspacedScript(c) {
    const cp = c.codePointAt(0)
    for (const [lo, hi] of UNSPACED_SCRIPT_RANGES) {
        if (cp < lo) {
            return false
        }
        if (cp <= hi) {
            return true
        }
    }
    return false
}

/** Check if a line may be broken between two adjacent characters. Only scripts written without
 * word spacing are considered - anywhere else a break opportunity is a space, which the chunk
 * splitting in Paragraph.FeedSpace() already provides. Kinsoku rules keep punctuation which
 * cannot start or end a line on the proper side of the break.
 * @param {string} prev Character preceding the candidate break position.
 * @param {string} cur Character following it.
 * @returns {boolean}
 */
function IsBreakOpportunity(prev, cur) {
    if (!IsUnspacedScript(prev) && !IsUnspacedScript(cur)) {
        return false
    }
    return !NO_BREAK_AFTER.has(prev) && !NO_BREAK_BEFORE.has(cur)
}

/** [cad fork] Slant of italic text (\f...|i1), deg: no italic fonts are loaded. */
const ITALIC_ANGLE = 12
/** [cad fork] How far apart the two copies of a bold glyph are, relative to the text height. */
const BOLD_OFFSET = 0.04

/** [cad fork] Whether two MTEXT character formats are the same. */
function SameStyle(a, b) {
    return a.color === b.color && a.fontSize === b.fontSize && a.widthFactor === b.widthFactor &&
        a.oblique === b.oblique && a.tracking === b.tracking && a.bold === b.bold &&
        a.italic === b.italic
}

/** Encapsulates layout calculations for a multiline-line text block. */
class TextBox {
    /**
     * @param {number} fontSize
     * @param {function(String): CharShape} charShapeProvider
     */
    constructor(fontSize, charShapeProvider) {
        this.fontSize = fontSize
        this.charShapeProvider = charShapeProvider
        this.curParagraph = new TextBox.Paragraph(this)
        this.paragraphs = [this.curParagraph]
        this.spaceShape = charShapeProvider(" ")
    }

    /** Add some formatted text to the box.
     * @param {MTextFormatEntity[]} formattedText Parsed formatted text.
     */
    FeedText(formattedText) {
        /* Null is default alignment which depends on attachment point. Not scoped: it belongs
         * to paragraphs.
         */
        let curAlignment = null

        /* [cad fork] Character format, which a {} scope keeps to itself: color (null for the
         * entity's own), height, width factor, obliquing, tracking, bold and italic.
         */
        const Feed = (items, style) => {
            this.curParagraph.SetStyle(style)
            for (const item of items) {
                switch (item.type) {

                case MTextFormatParser.EntityType.SCOPE:
                    Feed(item.content, {...style})
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.TEXT:
                    /* [cad fork] Shaped here, as the paragraph is reordered only when rendered. */
                    for (const c of ShapeArabic(item.content)) {
                        if (c === " ") {
                            this.curParagraph.FeedSpace()
                        } else {
                            this.curParagraph.FeedChar(c)
                        }
                    }
                    break

                case MTextFormatParser.EntityType.PARAGRAPH:
                    this.curParagraph = new TextBox.Paragraph(this)
                    this.curParagraph.SetAlignment(curAlignment)
                    this.curParagraph.SetStyle(style)
                    this.paragraphs.push(this.curParagraph)
                    break

                case MTextFormatParser.EntityType.NON_BREAKING_SPACE:
                    this.curParagraph.FeedChar(" ")
                    break

                case MTextFormatParser.EntityType.TAB:
                    this.curParagraph.FeedTab()
                    break

                case MTextFormatParser.EntityType.PARAGRAPH_ALIGNMENT: {
                    let a = null
                    switch (item.alignment) {
                    case "l":
                        a = TextBox.Paragraph.Alignment.LEFT
                        break
                    case "c":
                        a = TextBox.Paragraph.Alignment.CENTER
                        break
                    case "r":
                        a = TextBox.Paragraph.Alignment.RIGHT
                        break
                    case "d":
                        a = TextBox.Paragraph.Alignment.JUSTIFY
                        break
                    case "j":
                        a = null
                        break
                    }
                    this.curParagraph.SetAlignment(a)
                    curAlignment = a
                    break
                }

                case MTextFormatParser.EntityType.COLOR:
                    style.color = item.color
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.HEIGHT:
                    style.fontSize = item.relative ? style.fontSize * item.value : item.value
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.WIDTH:
                    style.widthFactor = item.relative ? style.widthFactor * item.value : item.value
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.TRACKING:
                    style.tracking = item.relative ? style.tracking * item.value : item.value
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.OBLIQUE:
                    style.oblique = item.value
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.FONT:
                    style.bold = item.bold
                    style.italic = item.italic
                    this.curParagraph.SetStyle(style)
                    break

                case MTextFormatParser.EntityType.STACK:
                    this.curParagraph.FeedStack(item.numerator, item.denominator, item.divider)
                    break
                }
            }
        }

        Feed(formattedText, {color: null, fontSize: this.fontSize, widthFactor: 1, oblique: 0,
                             tracking: 1, bold: false, italic: false})
    }

    *Render(position, width, rotation, direction, attachment, lineSpacing, color, layer,
            onBox = null) {
        for (const p of this.paragraphs) {
            p.BuildLines(width)
        }
        if (width === null || width === 0) {
            /* Find maximal paragraph width which will define overall box width. */
            width = 0
            for (const p of this.paragraphs) {
                const pWidth = p.GetMaxLineWidth()
                if (pWidth > width) {
                    width = pWidth
                }
            }
        }

        let defaultAlignment = TextBox.Paragraph.Alignment.LEFT
        switch (attachment) {
        case MTextAttachment.TOP_CENTER:
        case MTextAttachment.MIDDLE_CENTER:
        case MTextAttachment.BOTTOM_CENTER:
            defaultAlignment = TextBox.Paragraph.Alignment.CENTER
            break
        case MTextAttachment.TOP_RIGHT:
        case MTextAttachment.MIDDLE_RIGHT:
        case MTextAttachment.BOTTOM_RIGHT:
            defaultAlignment = TextBox.Paragraph.Alignment.RIGHT
            break
        }

        for (const p of this.paragraphs) {
            p.ApplyAlignment(width, defaultAlignment)
        }

        /* Box local coordinates have top-left corner origin, so Y values are negative. The
         * specified attachment should be used to obtain attachment point offset relatively to box
         * CS origin.
         */

        if (direction !== null) {
            /* Direction takes precedence over rotation if specified. */
            rotation = Math.atan2(direction.y, direction.x) * 180 / Math.PI
        }

        /* [cad fork] Each line is as high as its largest characters (\H codes), and the line
         * pitch follows: 5/3 of that height, times the spacing factor.
         */
        const pitch = lineSpacing * 5 / 3
        const lineSizes = []
        for (const p of this.paragraphs) {
            if (p.lines === null) {
                /* Paragraph always occupies at least one line. */
                lineSizes.push(p.style?.fontSize ?? this.fontSize)
            } else {
                for (const line of p.lines) {
                    lineSizes.push(line.GetFontSize() ?? this.fontSize)
                }
            }
        }
        const height = lineSizes.reduce((sum, size) => sum + size, 0) * pitch

        /* TOP_LEFT is the box origin itself. It is also the default for group 71, so an attachment
         * point which is absent or out of range gets it, as it gets left alignment above. ezdxf
         * reads the group the same way.
         */
        let origin = new Vector2()
        switch (attachment) {
        case MTextAttachment.TOP_CENTER:
            origin.x = width / 2
            break
        case MTextAttachment.TOP_RIGHT:
            origin.x = width
            break
        case MTextAttachment.MIDDLE_LEFT:
            origin.y = -height / 2
            break
        case MTextAttachment.MIDDLE_CENTER:
            origin.x = width / 2
            origin.y = -height / 2
            break
        case MTextAttachment.MIDDLE_RIGHT:
            origin.x = width
            origin.y = -height / 2
            break
        case MTextAttachment.BOTTOM_LEFT:
            origin.y = -height
            break
        case MTextAttachment.BOTTOM_CENTER:
            origin.x = width / 2
            origin.y = -height
            break
        case MTextAttachment.BOTTOM_RIGHT:
            origin.x = width
            origin.y = -height
            break
        }

        /* Transform for each chunk insertion point. */
        const transform = new Matrix3().makeTranslation(-origin.x, -origin.y)
        MatrixRotateCW(transform, -rotation * Math.PI / 180)
        MatrixTranslate(transform, position.x, position.y)

        if (onBox) {
            /* [cad fork] Box local coordinates have the top-left corner at the origin. */
            const corners = [[0, -height], [width, -height], [width, 0], [0, 0]]
            onBox(corners.map(([x, y]) => new Vector2(x, y).applyMatrix3(transform)))
        }

        let lineIdx = 0
        let y = -(lineSizes[0] ?? this.fontSize)
        /* Baseline of the next line. */
        const NextLine = () => {
            lineIdx++
            if (lineIdx < lineSizes.length) {
                y -= lineSizes[lineIdx] * pitch
            }
        }
        for (const p of this.paragraphs) {
            if (p.lines === null) {
                NextLine()
                continue
            }
            for (const line of p.lines) {
                if (p.hasRtl) {
                    yield* p.RenderBidiLine(line, y, transform, rotation, color, layer)
                    NextLine()
                    continue
                }
                for (let chunkIdx = line.startChunkIdx;
                     chunkIdx < line.startChunkIdx + line.numChunks;
                    chunkIdx++) {

                    const chunk = p.chunks[chunkIdx]
                    let x = chunk.position
                    /* First chunk of continuation line never prepended by whitespace. */
                    if (chunkIdx === 0 || chunkIdx !== line.startChunkIdx) {
                        x += chunk.GetSpacingWidth()
                    }
                    yield* chunk.Render(x, y, transform, rotation, color, layer)
                }
                NextLine()
            }
        }
    }
}

TextBox.Paragraph = class {
    constructor(textBox) {
        this.textBox = textBox
        this.chunks = []
        this.curChunk = null
        this.alignment = null
        this.lines = null
        //XXX for now applied to next chunks until advanced formatting implemented
        this.color = null
        /* [cad fork] Character format for the next chunks, see TextBox.FeedText(). */
        this.style = null
        /* [cad fork] The format changed since the current chunk started, so the next character
         * starts a new one.
         */
        this.styleChanged = false
        /* [cad fork] Whether it has right-to-left characters, so is laid out in bidi order. */
        this.hasRtl = false
        /* [cad fork] "ltr" or "rtl", once known. */
        this.direction = null
    }

    /** Feed character for current chunk. Spaces should be fed by FeedSpace() method. If space
     * character is fed into this method, it is interpreted as non-breaking space.
     */
    FeedChar(c) {
        const shape = this.textBox.charShapeProvider(c)
        if (shape === null) {
            return
        }
        if (HasRtl(c)) {
            this.hasRtl = true
        }
        /* A chunk is the unit lines are built from, so a break opportunity inside a run of
         * characters has to start a new one. Scripts written without spaces have no other one.
         */
        this._ApplyStyleToSpaces()
        if (this.curChunk === null || this.curChunk.stack !== null || this.curChunk.isTab ||
            (this.curChunk.lastChar !== null &&
             IsBreakOpportunity(this.curChunk.lastChar, c))) {

            this._AddChunk()
        } else if (this.styleChanged) {
            /* [cad fork] A format change inside a word: a new chunk for the new format, which
             * the line breaking and justification keep with the word.
             */
            this._AddChunk(true)
        }
        this.curChunk.PushChar(c, shape)
    }

    /** [cad fork] A format change right after spaces applies to the chunk those spaces lead:
     * the spaces stay in front of the next word instead of in a chunk of their own (which
     * would have no width).
     */
    _ApplyStyleToSpaces() {
        const chunk = this.curChunk
        if (this.styleChanged && chunk !== null && chunk.lastChar === null &&
            chunk.stack === null && !chunk.isTab) {

            chunk.fontSize = this.style?.fontSize ?? chunk.fontSize
            chunk.color = this.color
            this.styleChanged = false
        }
    }

    FeedSpace() {
        if (this.curChunk === null || this.curChunk.lastChar !== null ||
            this.curChunk.stack !== null || this.curChunk.isTab) {

            this._AddChunk()
        }
        this.curChunk.PushSpace()
    }

    /** Feed a tabulator (\^I control code). It always occupies a chunk of its own, because its
     * width is not known until the chunk's position in the line is.
     */
    FeedTab() {
        this._AddChunk()
        this.curChunk.PushTab()
    }

    /** Feed stacked text (\S format code). It always occupies a chunk of its own.
     * @param {string} numerator
     * @param {string} denominator
     * @param {string} divider One of "^", "/", "#".
     */
    FeedStack(numerator, denominator, divider) {
        this._ApplyStyleToSpaces()
        if (this.curChunk === null || this.curChunk.lastChar !== null ||
            this.curChunk.stack !== null || this.curChunk.isTab || this.styleChanged) {

            this._AddChunk()
        }
        this.curChunk.PushStack(numerator, denominator, divider,
                                this.textBox.charShapeProvider)
    }

    SetAlignment(alignment) {
        this.alignment = alignment
    }

    /** [cad fork] Sets the character format for the next chunks (color included).
     * @param {{color: ?number, fontSize: number, widthFactor: number, oblique: number,
     *  tracking: number, bold: boolean, italic: boolean}} style
     */
    SetStyle(style) {
        if (this.style !== null && SameStyle(this.style, style)) {
            return
        }
        this.style = {...style}
        this.color = style.color
        this.styleChanged = true
    }

    /** Group chunks into lines.
     *
     * @param {?number} boxWidth Box width. Do not wrap lines if null (one line is created).
     */
    BuildLines(boxWidth) {
        if (this.curChunk === null) {
            return
        }
        this.lines = []
        let startChunkIdx = 0
        let curChunkIdx = 0
        let curWidth = 0

        const CommitLine = () => {
            this.lines.push(new TextBox.Paragraph.Line(this,
                                                       startChunkIdx,
                                                       curChunkIdx - startChunkIdx,
                                                       curWidth))
            startChunkIdx = curChunkIdx
            curWidth = 0
        }

        for (; curChunkIdx < this.chunks.length; curChunkIdx++) {
            const chunk = this.chunks[curChunkIdx]
            let chunkWidth = chunk.GetWidth(curWidth,
                                            startChunkIdx === 0 || curChunkIdx !== startChunkIdx)
            /* A tabulator is whitespace, so a line never breaks on one - the word after it
             * breaks instead. Its width was also measured from the position it holds now, and a
             * commit here would move it to the start of the line and leave that width stale.
             */
            if (boxWidth !== null && boxWidth !== 0 && !chunk.isTab) {
                if (curWidth + chunkWidth > boxWidth) {
                    if (curChunkIdx == 0 && chunk.leadingSpaces > 0) {
                        /* Special handling for initial leading spaces. In case the first word with
                         * spaces exceeds box width, empty line should be inserted for spaces, and
                         * the word is placed on the next line. This behavior is described in ezdxf
                         * (https://ezdxf.readthedocs.io/en/stable/dxfinternals/rendering_of_dxf_content.html#mtext)
                         * and reported by users as actual AutoCAD behavior.
                         */
                        this.lines.push(
                            new TextBox.Paragraph.Line(this, startChunkIdx, startChunkIdx, 0))
                        /* Trim leading spaces in next line with the word. */
                        chunk.leadingSpaces = 0
                        chunkWidth = chunk.GetWidth(curWidth, false)
                    }
                    /* [cad fork] A word split by a format change breaks as a whole, before its
                     * first chunk; one that alone fills the line does not break.
                     */
                    let wordStart = curChunkIdx
                    while (wordStart > startChunkIdx && this.chunks[wordStart].joined) {
                        wordStart--
                    }
                    if (curWidth !== 0 && wordStart < curChunkIdx && wordStart > startChunkIdx) {
                        curWidth = this.chunks[wordStart].position
                        curChunkIdx = wordStart
                        CommitLine()
                        /* Lay out the word again from the start of the new line. */
                        curChunkIdx--
                        continue
                    }
                    if (curWidth !== 0 && wordStart > startChunkIdx) {
                        CommitLine()
                        /* The chunk now starts a line, and a line-leading chunk is rendered at
                         * its position with no spacing in front of it. Its width was measured
                         * with that spacing, so measure it again or the rest of the line is
                         * shifted right by the spaces, and the line width used to align it is
                         * overstated by the same amount.
                         */
                        chunkWidth = chunk.GetWidth(curWidth, false)
                    }
                }
            }
            chunk.position = curWidth
            /* [cad fork] A tabulator's width is only known here, from where it lands. */
            chunk.layoutWidth = chunkWidth
            curWidth += chunkWidth
        }
        if (startChunkIdx !== curChunkIdx && curWidth !== 0) {
            CommitLine()
        }
    }

    GetMaxLineWidth() {
        if (this.lines === null) {
            return 0
        }
        let maxWidth = 0
        for (const line of this.lines) {
            if (line.width > maxWidth) {
                maxWidth = line.width
            }
        }
        return maxWidth
    }

    ApplyAlignment(boxWidth, defaultAlignment) {
        if (this.lines) {
            for (const line of this.lines) {
                line.ApplyAlignment(boxWidth, defaultAlignment)
            }
        }
    }

    /** [cad fork] Render a line in bidi order. The line was broken and aligned in logical
     * order, which gives where it starts and how wide it is; its characters are then drawn from
     * there in the order the bidi algorithm gives. Justified lines lose the extra spacing
     * between words.
     * @param {TextBox.Paragraph.Line} line
     * @param {number} y Baseline in the text box.
     * @param {Matrix3} transform Text box transform.
     * @param {?number} rotation Text box rotation, deg.
     * @param {number} color
     * @param {?string} layer
     * @returns {Generator<Entity>} Rendering entities.
     */
    *RenderBidiLine(line, y, transform, rotation, color, layer) {
        if (this.direction === null) {
            const text = this._BidiItems(0, this.chunks.length).map(item => item.char).join("")
            this.direction = ParagraphDirection(text)
        }
        const items = this._BidiItems(line.startChunkIdx, line.numChunks)
        const {order, mirrored} = ReorderLine(items.map(item => item.char), this.direction)
        let x = this.chunks[line.startChunkIdx]?.position ?? 0
        for (const idx of order) {
            const item = items[idx]
            if (item.render) {
                yield* item.render(x, y, mirrored.get(idx), transform, rotation, color, layer)
            }
            x += item.width
        }
    }

    /** [cad fork] The characters of a run of chunks, in logical order, each with its width and
     * how to draw it at a position. Leading spaces of the line's first chunk are left out, as
     * the chunk renderer does.
     */
    _BidiItems(startChunkIdx, numChunks) {
        const items = []
        const provider = this.textBox.charShapeProvider
        for (let idx = startChunkIdx; idx < startChunkIdx + numChunks; idx++) {
            const chunk = this.chunks[idx]
            if ((idx === 0 || idx !== startChunkIdx) && chunk.leadingSpaces > 0) {
                items.push({char: " ", width: chunk.GetSpacingWidth(), render: null})
            }
            if (chunk.isTab) {
                items.push({char: "\t", width: chunk.layoutWidth ?? 0, render: null})
            } else if (chunk.stack !== null) {
                items.push({
                    char: "\ufffc",
                    width: chunk.stack.GetWidth(),
                    render: (x, y, _mirrored, transform, rotation, color, layer) =>
                        chunk.stack.Render(x, y, transform, rotation, color, layer)
                })
            } else if (chunk.block !== null) {
                const block = chunk.block
                block.glyphs.forEach((glyph, i) => {
                    const end = block.glyphs[i + 1]?.x ?? block.GetCurrentPosition()
                    items.push({
                        char: glyph.char,
                        width: end - glyph.x,
                        render: (x, y, mirroredChar, transform, rotation, color, layer) => {
                            const shape = (mirroredChar && provider(mirroredChar)) || glyph.shape
                            return block.RenderGlyph(shape, x, y, transform, color, layer)
                        }
                    })
                })
            }
        }
        return items
    }

    /** @param {boolean} joined [cad fork] Continues the previous chunk's word. */
    _AddChunk(joined = false) {
        this.curChunk = new TextBox.Paragraph.Chunk(this, this.style?.fontSize ??
                                                    this.textBox.fontSize, this.color,
                                                    this.curChunk)
        this.curChunk.joined = joined
        this.styleChanged = false
        this.chunks.push(this.curChunk)
    }
}

TextBox.Paragraph.Alignment = Object.freeze({
    LEFT: 0,
    CENTER: 1,
    RIGHT: 2,
    JUSTIFY: 3
})

TextBox.Paragraph.Chunk = class {
    /**
     * @param {TextBox.Paragraph} paragraph
     * @param {number} fontSize
     * @param {number|null} color
     * @param {?TextBox.Paragraph.Chunk} prevChunk
     */
    constructor(paragraph, fontSize, color, prevChunk) {
        this.paragraph = paragraph
        this.fontSize = fontSize
        this.color = color
        this.prevChunk = prevChunk
        this.lastChar = null
        this.lastShape = null
        this.leadingSpaces = 0
        this.spaceStartKerning = null
        this.spaceEndKerning = null
        this.block = null
        this.stack = null
        this.position = null
        this.isTab = false
        /* [cad fork] Continues the previous chunk's word (split by a format change). */
        this.joined = false
    }

    PushSpace() {
        if (this.block || this.stack || this.isTab) {
            throw new Error("Illegal operation")
        }
        this.leadingSpaces++
    }

    /** Make this chunk a tabulator. It holds no glyphs; its width is the distance from wherever
     * it lands to the next tab stop, so it is resolved in GetWidth() rather than here.
     */
    PushTab() {
        if (this.block || this.stack || this.leadingSpaces) {
            throw new Error("Illegal operation")
        }
        this.isTab = true
    }

    /**
     * @param {string} char
     * @param {CharShape} shape
     */
    PushChar(char, shape) {
        if (this.spaceStartKerning === null) {
            if (this.leadingSpaces === 0) {
                this.spaceStartKerning = 0
                this.spaceEndKerning = 0
            } else {
                if (this.prevChunk && this.prevChunk.lastShape &&
                    this.prevChunk.fontSize === this.fontSize &&
                    this.prevChunk.lastShape.font === this.paragraph.textBox.spaceShape.font) {

                    this.spaceStartKerning =
                        this.prevChunk.lastShape.font.GetKerning(this.prevChunk.lastChar, " ")
                } else {
                    this.spaceStartKerning = 0
                }
                if (shape.font === this.paragraph.textBox.spaceShape.font) {
                    this.spaceEndKerning = shape.font.GetKerning(" ", char)
                } else {
                    this.spaceEndKerning = 0
                }
            }
        }

        if (this.block === null) {
            this.block = new TextBlock(this.fontSize, this.color, this.paragraph.style)
        }
        this.block.PushChar(char, shape)

        this.lastChar = char
        this.lastShape = shape
    }

    /** Fill the chunk with stacked text (\S format code).
     * @param {string} numerator
     * @param {string} denominator
     * @param {string} divider One of "^", "/", "#".
     * @param {function(string): ?CharShape} charShapeProvider
     */
    PushStack(numerator, denominator, divider, charShapeProvider) {
        if (this.spaceStartKerning === null) {
            /* Kerning against a stack is not defined, so leading spaces keep their bare width. */
            this.spaceStartKerning = 0
            this.spaceEndKerning = 0
        }
        this.stack = new TextStack(this.fontSize, this.color, divider)
        this.stack.Fill(numerator, denominator, charShapeProvider)
    }

    GetSpacingWidth() {
        return (this.leadingSpaces * this.paragraph.textBox.spaceShape.advance +
            this.spaceStartKerning + this.spaceEndKerning) * this.fontSize
    }

    /** @param {number} xPos Where the chunk starts within its line. Only a tabulator's width
     *  depends on it.
     * @param {boolean} withSpacing Whether to include the leading spaces.
     * @returns {number} Chunk width.
     */
    GetWidth(xPos, withSpacing) {
        if (this.isTab) {
            const step = DEFAULT_TAB_STOP_INTERVAL * this.paragraph.textBox.fontSize
            if (!(step > 0)) {
                return 0
            }
            return (Math.floor(xPos / step) + 1) * step - xPos
        }
        let width
        if (this.stack !== null) {
            width = this.stack.GetWidth()
        } else if (this.block !== null) {
            width = this.block.GetCurrentPosition()
        } else {
            return 0
        }
        if (withSpacing) {
            width += this.GetSpacingWidth()
        }
        return width
    }

    /** @param {number} x Chunk position in the text box.
     * @param {number} y Text line baseline in the text box.
     * @param {Matrix3} transform Text box transform.
     * @param {?number} rotation Text box rotation, deg.
     * @param {number} color
     * @param {?string} layer
     * @returns {Generator<Entity>} Rendering entities.
     */
    *Render(x, y, transform, rotation, color, layer) {
        if (this.stack !== null) {
            yield* this.stack.Render(x, y, transform, rotation, color, layer)
            return
        }
        if (this.block === null) {
            return
        }
        const v = new Vector2(x, y)
        v.applyMatrix3(transform)
        yield* this.block.RenderAtPenOrigin(v, rotation, color, layer)
    }
}

TextBox.Paragraph.Line = class {
    constructor(paragraph, startChunkIdx, numChunks, width) {
        this.paragraph = paragraph
        this.startChunkIdx = startChunkIdx
        this.numChunks = numChunks
        this.width = width
    }

    ApplyAlignment(boxWidth, defaultAlignment) {
        let alignment = this.paragraph.alignment ?? defaultAlignment
        switch (alignment) {
        case TextBox.Paragraph.Alignment.LEFT:
            break
        case TextBox.Paragraph.Alignment.CENTER: {
            const offset = (boxWidth - this.width) / 2
            this.ForEachChunk(chunk => chunk.position += offset)
            break
        }
        case TextBox.Paragraph.Alignment.RIGHT: {
            const offset = boxWidth - this.width
            this.ForEachChunk(chunk => chunk.position += offset)
            break
        }
        case TextBox.Paragraph.Alignment.JUSTIFY: {
            const space = boxWidth - this.width
            /* [cad fork] Space goes between words, not between the chunks of a word split by a
             * format change.
             */
            const chunks = []
            this.ForEachChunk(chunk => chunks.push(chunk))
            const gaps = chunks.filter((chunk, i) => i > 0 && !chunk.joined).length
            if (space <= 0 || gaps === 0) {
                break
            }
            const step = space / gaps
            let offset = 0
            chunks.forEach((chunk, i) => {
                if (i > 0 && !chunk.joined) {
                    offset += step
                }
                chunk.position += offset
            })
            break
        }
        default:
            throw new Error("Unhandled alignment: " + this.paragraph.alignment)
        }
    }

    /** [cad fork] @returns {?number} Height of the line's largest characters, null if none. */
    GetFontSize() {
        let size = null
        this.ForEachChunk(chunk => {
            if (chunk.block !== null || chunk.stack !== null) {
                size = Math.max(size ?? 0, chunk.fontSize)
            }
        })
        return size
    }

    ForEachChunk(handler) {
        for (let i = 0; i < this.numChunks; i++) {
            handler(this.paragraph.chunks[this.startChunkIdx + i])
        }
    }
}

/** Encapsulates calculations for a single-line text block. */
class TextBlock {
    /**
     * @param {number} fontSize
     * @param {?number} color
     * @param {?{widthFactor: number, oblique: number, tracking: number, bold: boolean,
     *  italic: boolean}} style [cad fork] MTEXT character format.
     */
    constructor(fontSize, color, style = null) {
        this.fontSize = fontSize
        this.color = color
        /* [cad fork] Glyph shape from the MTEXT format. Italic is drawn slanted, as no italic
         * fonts are loaded, and bold with each glyph drawn twice, a little apart.
         */
        this.widthFactor = style?.widthFactor ?? 1
        this.tracking = style?.tracking ?? 1
        const slant = (style?.oblique ?? 0) + (style?.italic ? ITALIC_ANGLE : 0)
        this.shear = Math.tan(slant * Math.PI / 180)
        this.boldOffset = style?.bold ? BOLD_OFFSET * fontSize : 0
        /* Element is {shape: CharShape, vertices: ?{Vector2}[]} */
        this.glyphs = []
        this.bounds = null
        this.curX = 0
        this.prevChar = null
        this.prevFont = null
        /* [cad fork] Lowest descender line of the fonts used, for BOTTOM alignment. */
        this.descender = 0
    }

    /**
     * @param {string} char
     * @param {CharShape} shape
     */
    PushChar(char, shape) {
        /* Initially store with just font size and characters position applied. Origin is the first
         * character base point.
         */
        let offset
        if (this.prevChar !== null && this.prevFont === shape.font) {
            offset = this.prevFont.GetKerning(this.prevChar, char)
        } else {
            offset = 0
        }
        const x = this.curX + offset * this.fontSize * this.widthFactor
        let vertices = null
        let indices = null
        if (shape.vertices && shape.vertices.length > 0) {
            ({vertices, indices} = this._GlyphMesh(shape, x, 0))
            const size = this.fontSize
            /* The slant moves the top of the glyph, by the shear times its height. */
            const xMin = x + shape.bounds.xMin * size * this.widthFactor +
                Math.min(0, this.shear * shape.bounds.yMin * size)
            const xMax = x + shape.bounds.xMax * size * this.widthFactor +
                Math.max(0, this.shear * shape.bounds.yMax * size) + this.boldOffset
            const yMin = shape.bounds.yMin * this.fontSize
            const yMax = shape.bounds.yMax * this.fontSize
            /* Leading/trailing spaces not accounted intentionally now. */
            if (this.bounds === null) {
                this.bounds = {xMin, xMax, yMin, yMax}
            } else {
                if (xMin < this.bounds.xMin) {
                    this.bounds.xMin = xMin
                }
                if (yMin < this.bounds.yMin) {
                    this.bounds.yMin = yMin
                }
                if (xMax > this.bounds.xMax) {
                    this.bounds.xMax = xMax
                }
                if (yMax > this.bounds.yMax) {
                    this.bounds.yMax = yMax
                }
            }
        }
        this.curX = x + shape.advance * this.fontSize * this.widthFactor * this.tracking
        /* [cad fork] Character and pen position, for drawing the glyph elsewhere in bidi order. */
        this.glyphs.push({shape, vertices, indices, char, x})
        this.prevChar = char
        this.prevFont = shape.font
        if (shape.font) {
            this.descender = Math.min(this.descender, shape.font.descender * this.fontSize)
        }
    }

    GetCurrentPosition() {
        return this.curX
    }

    /**
     * @param {{x: number, y: number}} startPos TEXT group first alignment point.
     * @param {?{x: number, y: number}} endPos TEXT group second alignment point.
     * @param {?number} rotation Rotation attribute, deg.
     * @param {?number} widthFactor Relative X scale factor (group 41).
     * @param {?number} hAlign Horizontal text justification type code (group 72).
     * @param {?number} vAlign Vertical text justification type code (group 73).
     * @param {number} color
     * @param {?string} layer
     * @param {?{obliqueAngle: ?number, backward: ?boolean, upsideDown: ?boolean,
     *  onBox: ?function}} extra [cad fork] Obliquing angle (group 51, deg), text generation flags
     *  (group 71), and a callback given the box the text was drawn in.
     * @returns {Generator<Entity>} Rendering entities. Currently just indexed triangles for each
     *  glyph.
     */
    *Render(startPos, endPos, rotation, widthFactor, hAlign, vAlign, color, layer, extra = null) {

        if (this.bounds === null) {
            return
        }

        endPos = endPos ?? startPos
        if (rotation) {
            rotation *= -Math.PI / 180
        } else {
            rotation = 0
        }
        widthFactor = widthFactor ?? 1
        hAlign = hAlign ?? HAlign.LEFT
        vAlign = vAlign ?? VAlign.BASELINE

        /* [cad fork] Alignment follows AutoCAD: horizontally on the text's ink, vertically on the
         * nominal text height, which is the height of capitals (TOP and MIDDLE do not depend on
         * which letters the text has). BOTTOM is the font's descender line. The vertical
         * alignment only applies to LEFT, CENTER and RIGHT; ALIGNED and FIT span the text's ink
         * from the first point to the second, and MIDDLE centers it both ways.
         */
        const {xMin, xMax, yMin, yMax} = this.bounds
        const inkWidth = xMax - xMin
        let origin = new Vector2()
        let scale = new Vector2(widthFactor, 1)
        let insertionPos =
            (hAlign === HAlign.LEFT && vAlign === VAlign.BASELINE) ||
            hAlign === HAlign.FIT || hAlign === HAlign.ALIGNED ?
            new Vector2(startPos.x, startPos.y) : new Vector2(endPos.x, endPos.y)

        const GetFitScale = () => {
            const width = Math.hypot(endPos.x - startPos.x, endPos.y - startPos.y)
            if (width < Number.MIN_VALUE * 2 || !(inkWidth > 0)) {
                return widthFactor
            }
            return width / inkWidth
        }

        const GetFitRotation = () => {
            return -Math.atan2(endPos.y - startPos.y, endPos.x - startPos.x)
        }

        let useVAlign = true
        switch (hAlign) {
        case HAlign.LEFT:
            break
        case HAlign.CENTER:
            origin.x = (xMin + xMax) / 2
            break
        case HAlign.RIGHT:
            origin.x = xMax
            break
        case HAlign.MIDDLE:
            origin.x = (xMin + xMax) / 2
            origin.y = (yMin + yMax) / 2
            useVAlign = false
            break
        case HAlign.ALIGNED: {
            const f = GetFitScale()
            scale.x = f
            scale.y = f
            origin.x = xMin
            rotation = GetFitRotation()
            useVAlign = false
            break
        }
        case HAlign.FIT:
            scale.x = GetFitScale()
            origin.x = xMin
            rotation = GetFitRotation()
            useVAlign = false
            break
        default:
            console.warn("Unrecognized hAlign value: " + hAlign)
        }

        if (useVAlign) {
            switch (vAlign) {
            case VAlign.BASELINE:
                break
            case VAlign.BOTTOM:
                origin.y = Math.min(this.descender, yMin)
                break
            case VAlign.MIDDLE:
                origin.y = this.fontSize / 2
                break
            case VAlign.TOP:
                origin.y = this.fontSize
                break
            default:
                console.warn("Unrecognized vAlign value: " + vAlign)
            }
        }

        /* [cad fork] Obliquing slants the glyphs about the baseline, before they are aligned,
         * by the angle as seen: the X scale that follows would multiply the slant, so it is
         * divided out here.
         */
        const transform = new Matrix3()
        const oblique = extra?.obliqueAngle ? Math.tan(extra.obliqueAngle * Math.PI / 180) : 0
        if (oblique && scale.x !== 0) {
            transform.set(1, oblique * scale.y / scale.x, 0, 0, 1, 0, 0, 0, 1)
        }
        MatrixTranslate(transform, -origin.x, -origin.y)
        /* [cad fork] Backward and upside-down text is mirrored about the alignment point. */
        const mirrorX = extra?.backward ? -1 : 1
        const mirrorY = extra?.upsideDown ? -1 : 1
        MatrixScale(transform, scale.x * mirrorX, scale.y * mirrorY)
        MatrixRotateCW(transform, rotation)
        MatrixTranslate(transform, insertionPos.x, insertionPos.y)

        if (extra?.onBox) {
            /* The box from the baseline to the nominal height, over the ink's width: corners
             * counter-clockwise from the start of the baseline.
             */
            const corners = [[xMin, 0], [xMax, 0], [xMax, this.fontSize], [xMin, this.fontSize]]
            extra.onBox(corners.map(([x, y]) => new Vector2(x, y).applyMatrix3(transform)))
        }

        yield* this._RenderGlyphs(transform, color, layer)
    }

    /** Render the block with its pen origin - the start of the baseline, ahead of the first
     * glyph's left side bearing - placed at the specified position. Text box chunks are laid out
     * by accumulated pen advances, so anchoring one to its ink box instead would shift it left by
     * its own first glyph's bearing.
     * @param {Vector2} position Pen origin position.
     * @param {?number} rotation Rotation, deg.
     * @param {number} color
     * @param {?string} layer
     * @returns {Generator<Entity>} Rendering entities.
     */
    *RenderAtPenOrigin(position, rotation, color, layer) {
        if (this.bounds === null) {
            return
        }
        const transform = new Matrix3()
        MatrixRotateCW(transform, rotation ? -rotation * Math.PI / 180 : 0)
        MatrixTranslate(transform, position.x, position.y)
        yield* this._RenderGlyphs(transform, color, layer)
    }

    /** [cad fork] Render one glyph with its pen origin at (x, y) in the text box.
     * @param {CharShape} shape
     * @param {number} x
     * @param {number} y
     * @param {Matrix3} transform Text box transform.
     * @param {number} color
     * @param {?string} layer
     * @returns {Generator<Entity>} Rendering entities.
     */
    *RenderGlyph(shape, x, y, transform, color, layer) {
        if (!shape.vertices || shape.vertices.length === 0) {
            return
        }
        const {vertices, indices} = this._GlyphMesh(shape, x, y)
        for (const v of vertices) {
            v.applyMatrix3(transform)
        }
        yield new Entity({
            type: Entity.Type.TRIANGLES,
            vertices,
            indices,
            layer, color: this.color ?? color
        })
    }

    /** [cad fork] A glyph's triangles with its pen origin at (x, y), in this block's format.
     * @returns {{vertices: Vector2[], indices: number[]}}
     */
    _GlyphMesh(shape, x, y) {
        const size = this.fontSize
        const wf = this.widthFactor
        const shear = this.shear
        const vertices = shape.vertices.map(v =>
            new Vector2(x + (v.x * wf + v.y * shear) * size, y + v.y * size))
        if (this.boldOffset === 0) {
            return {vertices, indices: shape.indices}
        }
        const n = vertices.length
        const offset = this.boldOffset
        return {
            vertices: vertices.concat(vertices.map(v => new Vector2(v.x + offset, v.y))),
            indices: shape.indices.concat(shape.indices.map(i => i + n))
        }
    }

    /**
     * @param {Matrix3} transform Applied to each glyph vertex.
     * @param {number} color
     * @param {?string} layer
     * @returns {Generator<Entity>} Rendering entities.
     */
    *_RenderGlyphs(transform, color, layer) {
        for (const glyph of this.glyphs) {
            if (glyph.vertices) {
                for (const v of glyph.vertices) {
                    v.applyMatrix3(transform)
                }
                yield new Entity({
                   type: Entity.Type.TRIANGLES,
                   vertices: glyph.vertices,
                   indices: glyph.indices,
                   layer, color: this.color ?? color
                })
            }
        }
    }
}

/** Encapsulates layout calculations for stacked text (\S format code) - a pair of text pieces
 * drawn one above the other, optionally separated by a divider line.
 */
class TextStack {
    /**
     * @param {number} fontSize Font size of the surrounding text.
     * @param {?number} color
     * @param {string} divider One of "^" (no divider line), "/" (horizontal divider line) or "#"
     *  (slanted divider line).
     */
    constructor(fontSize, color, divider) {
        this.fontSize = fontSize
        this.color = color
        this.divider = divider
        //XXX The stack height the drawing carries, and any \H scope around the code, are both
        // ignored, so the pieces are always drawn at the AutoCAD default fraction of the
        // surrounding text height.
        this.partSize = fontSize * TextStack.SIZE_RATIO
        this.top = new TextBlock(this.partSize, color)
        this.bottom = new TextBlock(this.partSize, color)
    }

    /**
     * @param {string} numerator
     * @param {string} denominator
     * @param {function(string): ?CharShape} charShapeProvider
     */
    Fill(numerator, denominator, charShapeProvider) {
        for (const [text, block] of [[numerator, this.top], [denominator, this.bottom]]) {
            for (const c of text) {
                const shape = charShapeProvider(c)
                if (shape !== null) {
                    block.PushChar(c, shape)
                }
            }
        }
    }

    /** @returns {number} Width occupied by the stack. */
    GetWidth() {
        const top = this.top.GetCurrentPosition()
        const bottom = this.bottom.GetCurrentPosition()
        if (this.divider === "#") {
            /* Diagonal stack places the pieces side by side. */
            return top + bottom
        }
        return Math.max(top, bottom)
    }

    /** @param {number} x Chunk position in the text box.
     * @param {number} y Baseline of the surrounding text in the text box.
     * @param {Matrix3} transform Text box transform.
     * @param {?number} rotation Text box rotation, deg.
     * @param {number} color
     * @param {?string} layer
     * @returns {Generator<Entity>} Rendering entities.
     */
    *Render(x, y, transform, rotation, color, layer) {
        const size = this.partSize
        const width = this.GetWidth()
        const topWidth = this.top.GetCurrentPosition()
        const bottomWidth = this.bottom.GetCurrentPosition()
        /* Baseline to baseline, leaving the same gap between the pieces ezdxf does. The pair
         * spans from the bottom baseline to the top of the upper piece, and is centered on the
         * middle of the surrounding text, so that a divider line runs where a horizontal fraction
         * bar is expected.
         */
        const separation = size * (2 * TextStack.HEIGHT_SCALE - 1)
        const middle = y + this.fontSize / 2
        const bottomY = middle - (separation + size) / 2
        const topY = bottomY + separation
        let topX, bottomX
        if (this.divider === "#") {
            topX = x
            bottomX = x + topWidth
        } else {
            topX = x + (width - topWidth) / 2
            bottomX = x + (width - bottomWidth) / 2
        }

        const Place = (px, py) => new Vector2(px, py).applyMatrix3(transform)

        yield* this.top.RenderAtPenOrigin(Place(topX, topY), rotation, color, layer)
        yield* this.bottom.RenderAtPenOrigin(Place(bottomX, bottomY), rotation, color, layer)

        if (this.divider === "^") {
            return
        }
        let vertices
        if (this.divider === "/") {
            vertices = [Place(x, middle), Place(x + width, middle)]
        } else {
            /* The slanted line crosses the junction of the two pieces, spanning the full stack
             * height.
             */
            const slant = size / 2
            vertices = [Place(x + topWidth - slant, bottomY),
                        Place(x + topWidth + slant, topY + size)]
        }
        yield new Entity({
            type: Entity.Type.LINE_SEGMENTS,
            vertices,
            layer,
            color: this.color ?? color
        })
    }
}

/** Size of each stacked piece relative to the surrounding text height. Matches the AutoCAD
 * default stack height.
 */
TextStack.SIZE_RATIO = 0.7

/** Height of the pair relative to the two pieces together, so the part above 1 is the gap between
 * them. The value ezdxf lays fractions out with.
 */
TextStack.HEIGHT_SCALE = 1.2
