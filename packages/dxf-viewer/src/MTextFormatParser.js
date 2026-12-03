/** Parses MTEXT formatted text into more convenient intermediate representation. The MTEXT
 * formatting is not well documented, the only sources I found:
 * https://web.archive.org/web/20250910173415/https://adndevblog.typepad.com/autocad/2017/09/dissecting-mtext-format-codes.html
 * https://ezdxf.readthedocs.io/en/stable/dxfentities/mtext.html#mtext-inline-codes
 */

import colorTable from "./parser/AutoCadColorIndex.js"

const State = Object.freeze({
    TEXT: 0,
    ESCAPE: 1,
    /* Skip currently unsupported format codes till ';' */
    SKIP_FORMAT: 2,
    /* Scanning the argument list of a \p paragraph properties code, until its ";". */
    PARAGRAPH_PROPS: 3,
    /* The character after "q" in that list, which is the alignment. */
    PARAGRAPH_ALIGN: 4,
    /* Parsing \S stacking code user data. */
    STACK: 6,
    /* Parsing the character after "^" in a caret control code. */
    CARET: 7,
    /* [cad fork] Collecting the argument of a format code, until ";". */
    ARGUMENT: 8
})

const EntityType = Object.freeze({
    TEXT: 0,
    SCOPE: 1,
    PARAGRAPH: 2,
    NON_BREAKING_SPACE: 3,
    /** "alignment" property is either "r", "c", "l", "j", "d" for right, center, left, justify
     * (seems to be the same as left), distribute (justify) alignment, or "*" to reset to the
     * default. Anything else is treated as the default as well.
     */
    PARAGRAPH_ALIGNMENT: 4,
    /** \Cxxx color code. "color" property specified (index resolved to actual color value). */
    COLOR: 5,
    /** \S stacking code. "numerator", "denominator" and "divider" properties specified. The
     * divider is "^" for a tolerance-style stack without a divider line, "/" for a horizontal
     * fraction, "#" for a diagonal one.
     */
    STACK: 6,
    /** "^I" tabulator control code, or a literal tab character. Advances to the next tab stop. */
    TAB: 7,
    /** [cad fork] \H text height: "value", and "relative" when it is a factor ("\H2x;"). */
    HEIGHT: 8,
    /** [cad fork] \W width factor: "value", "relative". */
    WIDTH: 9,
    /** [cad fork] \Q obliquing angle: "value" in degrees. */
    OBLIQUE: 10,
    /** [cad fork] \T tracking (character spacing factor): "value", "relative". */
    TRACKING: 11,
    /** [cad fork] \f or \F font: "family", "bold", "italic". */
    FONT: 12
    /* Many others are not yet implemented. */
})

/** Single letter format codes which are not terminated by ";". */
const shortFormats = new Set([
    "L", "l", "O", "o", "K", "k", "P", "X", "~"
])

const longFormats = new Set([
    "f", "F", "p", "Q", "H", "W", "S", "A", "C", "c", "T"
])

/** [cad fork] Format codes whose argument is collected and acted on. */
const argumentFormats = new Set(["f", "F", "Q", "H", "W", "T", "C", "c"])

const validEscapes = new Set([
    "\\", "{", "}"
])

/** Characters which separate numerator from denominator in a \S stacking code. */
const stackDividers = new Set([
    "^", "/", "#"
])

export class MTextFormatParser {

    constructor() {
        this.entities = []
    }

    Parse(text) {
        const n = text.length
        let textStart = 0
        let state = State.TEXT
        let scopeStack = []
        let curEntities = this.entities
        let curPos = 0
        /* [cad fork] Format code whose argument State.ARGUMENT collects. */
        let argumentCode = null
        const _this = this

        function EmitText() {
            if (state !== State.TEXT || textStart === curPos) {
                return
            }
            curEntities.push({
                type: EntityType.TEXT,
                content: text.slice(textStart, curPos)
            })
            textStart = curPos
        }

        function EmitEntity(type) {
            curEntities.push({type: type})
        }

        /** [cad fork] Act on the argument of a format code; malformed ones are dropped. */
        function EmitArgument(code, arg) {
            const num = parseFloat(arg)
            const relative = /x\s*$/i.test(arg)
            switch (code) {
            case "C": {
                const colorIndex = parseInt(arg)
                if (isNaN(colorIndex) || colorIndex < 0 || colorIndex > 256) {
                    return
                }
                /* 0 (ByBlock) and 256 (ByLayer) go back to the entity's own color. */
                const color = colorIndex === 0 || colorIndex === 256 ? null : colorTable[colorIndex]
                curEntities.push({type: EntityType.COLOR, color})
                return
            }
            case "c": {
                /* True color, as a 24-bit integer. */
                const rgb = parseInt(arg)
                if (!isNaN(rgb)) {
                    curEntities.push({type: EntityType.COLOR, color: rgb & 0xffffff})
                }
                return
            }
            case "H":
                if (num > 0) {
                    curEntities.push({type: EntityType.HEIGHT, value: num, relative})
                }
                return
            case "W":
                if (num > 0) {
                    curEntities.push({type: EntityType.WIDTH, value: num, relative})
                }
                return
            case "T":
                if (num > 0) {
                    curEntities.push({type: EntityType.TRACKING, value: num, relative})
                }
                return
            case "Q":
                if (!isNaN(num)) {
                    curEntities.push({type: EntityType.OBLIQUE, value: num})
                }
                return
            case "f":
            case "F": {
                /* "\fArial|b1|i0|c0|p34;": family, then flags. \F names an SHX font. */
                const [family, ...flags] = arg.split("|")
                curEntities.push({
                    type: EntityType.FONT,
                    family,
                    bold: flags.includes("b1"),
                    italic: flags.includes("i1")
                })
                return
            }
            }
        }

        /** Consume a \S stacking code user data, which spans from the character after "S" to the
         * terminating ";". Backslash escapes both the divider characters and the terminator, so
         * the whole expression is scanned here rather than by the main state machine.
         *
         * @param {number} start Index of the first character after "S".
         * @returns {number} Index of the terminating ";", or the text length if not terminated.
         */
        function EmitStack(start) {
            let numerator = ""
            let denominator = null
            let divider = null
            let pos = start
            for (; pos < n; pos++) {
                let c = text.charAt(pos)
                if (c === "\\" && pos + 1 < n) {
                    pos++
                    c = text.charAt(pos)
                } else if (c === ";") {
                    break
                } else if (divider === null && stackDividers.has(c)) {
                    divider = c
                    denominator = ""
                    continue
                }
                if (denominator === null) {
                    numerator += c
                } else {
                    denominator += c
                }
            }
            if (divider === null) {
                /* No divider - nothing is stacked, the user data is plain text. */
                if (numerator !== "") {
                    curEntities.push({type: EntityType.TEXT, content: numerator})
                }
                return pos
            }
            if (divider === "^" && denominator.startsWith(" ")) {
                /* Producers put a space after "^" so that the caret is not taken for a control
                 * character. It belongs to the encoding, not to the text.
                 */
                denominator = denominator.slice(1)
            }
            curEntities.push({type: EntityType.STACK, numerator, denominator, divider})
            return pos
        }

        function PushScope() {
            const scope = {
                type: EntityType.SCOPE,
                content: []
            }
            curEntities.push(scope)
            curEntities = scope.content
            scopeStack.push(scope)
        }

        function PopScope() {
            if (scopeStack.length === 0) {
                /* Stack underflow, just ignore now. */
                return
            }
            scopeStack.pop()
            if (scopeStack.length === 0) {
                curEntities = _this.entities
            } else {
                curEntities = scopeStack[scopeStack.length - 1].content
            }
        }

        for (;curPos < n; curPos++) {
            const c = text.charAt(curPos)

            switch (state) {

            case State.TEXT:
                if (c === "{") {
                    EmitText()
                    PushScope()
                    textStart = curPos + 1
                    continue
                }
                if (c === "}") {
                    EmitText()
                    PopScope()
                    textStart = curPos + 1
                    continue
                }
                if (c === "\\") {
                    EmitText()
                    state = State.ESCAPE
                    continue
                }
                if (c === "^") {
                    EmitText()
                    state = State.CARET
                    continue
                }
                if (c === "\t") {
                    /* A literal tab is the character "^I" encodes, and some producers write it
                     * as such.
                     */
                    EmitText()
                    EmitEntity(EntityType.TAB)
                    textStart = curPos + 1
                    continue
                }
                continue

            case State.ESCAPE:
                if (shortFormats.has(c)) {
                    switch (c) {
                    case "P":
                        EmitEntity(EntityType.PARAGRAPH)
                        break
                    case "~":
                        EmitEntity(EntityType.NON_BREAKING_SPACE)
                        break
                    }
                    state = State.TEXT
                    textStart = curPos + 1
                    continue
                }
                if (longFormats.has(c)) {
                    switch (c) {
                    case "p":
                        state = State.PARAGRAPH_PROPS
                        continue
                    case "S":
                        state = State.STACK
                        continue
                    }
                    if (argumentFormats.has(c)) {
                        argumentCode = c
                        textStart = curPos + 1
                        state = State.ARGUMENT
                        continue
                    }
                    state = State.SKIP_FORMAT
                    continue
                }
                /* [cad fork] A letter which is no format code, followed by an argument: hidden,
                 * like the codes that are not implemented. Without an argument (no ";" before
                 * the next space, backslash or brace) it stays text, as below.
                 */
                if (/[a-zA-Z]/.test(c)) {
                    const m = /^[^;\s\\{}]*;/.exec(text.slice(curPos + 1))
                    if (m) {
                        curPos += m[0].length
                        textStart = curPos + 1
                        state = State.TEXT
                        continue
                    }
                }
                /* Include current character into a next text chunk. Backslash is also included if
                 * character is not among allowed ones (that is how Autodesk viewer behaves).
                 */
                if (validEscapes.has(c)) {
                    textStart = curPos
                } else {
                    textStart = curPos - 1
                }
                state = State.TEXT
                continue

            case State.CARET:
                /* Caret notation: "^" and a letter stand for the control character 64 below it.
                 * Unlike the backslash codes this is an *encoding*, not formatting, so the caret
                 * never reaches the text - which is why "^ " is how a producer writes a literal
                 * one, and why the space after "^" in a \S stack is not part of the denominator.
                 */
                switch (c) {
                case "I":
                    EmitEntity(EntityType.TAB)
                    break
                case "J":
                    /* Line feed. */
                    EmitEntity(EntityType.PARAGRAPH)
                    break
                case "M":
                    /* Carriage return, always paired with "^J" - the line break is that one. */
                    break
                case " ":
                    curEntities.push({type: EntityType.TEXT, content: "^"})
                    break
                default:
                    /* Not a code this parser knows. Keep the caret as text and reprocess the
                     * character in TEXT state, so a "{", "}" or "\" following it is not eaten.
                     */
                    //XXX the rest of the caret range is left verbatim rather than decoded to its
                    // control character, which AutoCAD shows as a box
                    curEntities.push({type: EntityType.TEXT, content: "^"})
                    textStart = curPos
                    state = State.TEXT
                    curPos--
                    continue
                }
                state = State.TEXT
                textStart = curPos + 1
                continue

            case State.PARAGRAPH_PROPS:
                /* "\p" introduces a comma separated argument list: "i", "l" and "r" indents,
                 * "q" alignment, "t" tab stops, "s" line spacing, and an "x" marker whose
                 * placement has no rule. Only alignment is acted on, and the order the rest
                 * arrives in varies between producers, so every other character is skipped one
                 * at a time rather than tokenized - which is also what ezdxf does, and is why
                 * "\pxsm1,qc;" and "\pqc;" mean the same thing as "\pxqc;".
                 * See local/ezdxf/docs/source/dxfinternals/entities/mtext.rst.
                 */
                if (c === ";") {
                    textStart = curPos + 1
                    state = State.TEXT
                    continue
                }
                if (c === "q") {
                    state = State.PARAGRAPH_ALIGN
                }
                continue

            case State.PARAGRAPH_ALIGN:
                if (c === ";") {
                    /* "q" with no alignment after it. The terminator is still the list's. */
                    textStart = curPos + 1
                    state = State.TEXT
                    continue
                }
                /* "*" resets to the default, which is what an unrecognized letter yields too. */
                curEntities.push({type: EntityType.PARAGRAPH_ALIGNMENT, alignment: c})
                state = State.PARAGRAPH_PROPS
                continue

            case State.SKIP_FORMAT:
                if (c === ";") {
                    textStart = curPos + 1
                    state = State.TEXT
                }
                continue

            case State.STACK: {
                const end = EmitStack(curPos)
                curPos = end
                textStart = end + 1
                state = State.TEXT
                continue
            }

            case State.ARGUMENT:
                if (c === ";") {
                    EmitArgument(argumentCode, text.slice(textStart, curPos))
                    textStart = curPos + 1
                    state = State.TEXT
                }
                continue

            default:
                throw new Error("Unhandled state")
            }
        }

        EmitText()
    }

    /** @typedef {object} MTextFormatEntity
     * @property {number} type One of EntityType
     *
     * @returns {MTextFormatEntity[]} List of format chunks. Each chunk is either a text chunk with
     * TEXT type or some format entity. Entity with type SCOPE represents format scope which has
     * nested list of entities in "content" property.
     */
    GetContent() {
        return this.entities
    }

    /** Return only text chunks in a flattened sequence of strings. */
    *GetText() {

        function *TraverseItems(items) {
            for (const item of items) {
                if (item.type === EntityType.TEXT) {
                    yield item.content
                } else if (item.type === EntityType.STACK) {
                    yield item.numerator
                    yield item.denominator
                } else if (item.type === EntityType.SCOPE) {
                    yield *TraverseItems(item.content)
                }
            }
        }

        yield *TraverseItems(this.GetContent())
    }
}

MTextFormatParser.EntityType = EntityType
