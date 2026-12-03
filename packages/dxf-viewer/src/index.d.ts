/* `three` ships no type declarations of its own, so the THREE.* types below come from
 * `@types/three`, which is a regular dependency of this package for that reason. Without this
 * import the declarations reference an unresolved namespace and fail to compile for consumers who
 * have not set `skipLibCheck`.
 */
import type * as THREE from "three"

/** See TextRenderer.DefaultOptions for default values and documentation. */
export type TextRendererOptions = {
    curveSubdivision?: number,
    fallbackChar?: string
}

/** See DxfScene.DefaultOptions for default values and documentation. */
export type DxfSceneOptions = {
    arcTessellationAngle?: number,
    minArcTessellationSubdivisions?: number,
    wireframeMesh?: boolean,
    suppressPaperSpace?: boolean,
    textOptions?: TextRendererOptions,
}

/** See DxfViewer.DefaultOptions for default values and documentation. */
export type DxfViewerOptions = {
    canvasWidth?: number,
    canvasHeight?: number,
    autoResize?: boolean,
    clearColor?: THREE.Color,
    clearAlpha?: number,
    canvasAlpha?: boolean,
    canvasPremultipliedAlpha?: boolean,
    antialias?: boolean,
    colorCorrection?: boolean,
    blackWhiteInversion?: boolean,
    pointSize?: number,
    sceneOptions?: DxfSceneOptions,
    retainParsedDxf?: boolean,
    /** [cad fork] Draw lineweights (in screen pixels, at least one). Default true. */
    lineWeights?: boolean,
    /** [cad fork] Draw linetype dash patterns. Default true. */
    lineTypes?: boolean,
    preserveDrawingBuffer?: boolean,
    fileEncoding?: string
    renderer?: THREE.WebGLRenderer | null,
    /** Emit the "pointermove" event. Off by default: it fires at the pointer's rate and each
     *  one unprojects the cursor into scene coordinates.
     */
    pointerMoveEvent?: boolean,
}

export type DxfViewerLoadParams = {
    url: string,
    fonts?: string[] | null,
    progressCbk?: ((phase: "font" | "fetch" | "parse" | "prepare",
                   processedSize: number, totalSize: number) => void) | null,
    workerFactory?: (() => Worker) | null
}

export type LayerInfo = {
    name: string,
    displayName: string,
    color: number,
    /** False for a layer the drawing has switched off. Follows ShowLayer() afterwards. */
    visible: boolean
}

export type EventName = "loaded" | "cleared" | "destroyed" | "resized" | "pointerdown" |
    "pointerup" | "pointermove" | "viewChanged" | "message"

/** A parsed DXF document. The bundled parser has no type model of its own, so its output is
 * deliberately untyped here.
 */
export type ParsedDxf = any
/** [cad fork] One parsed entity (upstream parser format; fields depend on the type). */
export type ParsedDxfEntity = {type: string, sourceLine?: number, layer?: string, [key: string]: any}

export declare class DxfViewer {
    constructor(domContainer: HTMLElement, options?: DxfViewerOptions | null)
    Clear(): void
    Destroy(): void
    FitView(minX: number, maxX: number, minY: number, maxY: number, padding?: number): void
    GetCamera(): THREE.OrthographicCamera
    GetCanvas(): HTMLCanvasElement
    /** The parsed document, retained only when the `retainParsedDxf` option is set. */
    GetDxf(): ParsedDxf
    GetLayers(nonEmptyOnly?: boolean): Iterable<LayerInfo>
    /** [cad fork] Characters of the drawing's texts which none of the fonts has. */
    GetMissingChars(): string[]
    /** [cad fork] The box a top-level TEXT or MTEXT of the loaded file was drawn in: four
     * corners in drawing coordinates, counter-clockwise from the bottom left. An overlay group
     * from AddEntityOverlay() has the same for its entities in `userData.textBoxes`.
     */
    GetTextBox(sourceLine: number): {x: number, y: number}[] | null
    GetOrigin(): THREE.Vector2
    GetBounds(): {maxX: number, maxY: number, minX: number, minY: number} | null
    GetRenderer(): THREE.WebGLRenderer | null
    GetScene(): THREE.Scene
    HasRenderer(): boolean
    Load(params: DxfViewerLoadParams): Promise<void>
    Render(): void
    /** Change the frame buffer clear color, re-applying entity color correction to the loaded
     * drawing. Takes effect immediately, unlike the `clearColor` constructor option.
     */
    SetClearColor(color: THREE.Color | number | string): void
    SetSize(width: number, height: number): void
    SetView(center: THREE.Vector3, width: number): void
    ShowLayer(name: string, show: boolean): void
    /* [cad fork] Single-entity API; entities are identified by their source line (1-based line
     * of their "0" group code). See FORK.md.
     */
    /** The parsed top-level entity starting at this line (upstream parser format). */
    GetParsedEntity(line: number): ParsedDxfEntity | null
    /** The camera controls, e.g. to pause panning while dragging. */
    GetControls(): {enabled: boolean} | null
    /** Hide or show the loaded geometry of one entity (restored exactly when shown). */
    SetEntityHidden(line: number, hidden: boolean): void
    /** SetEntityHidden for many entities, drawn once. */
    SetEntitiesHidden(lines: number[], hidden: boolean): void
    /** [cad fork] Lineweights and/or linetypes on or off (both off: plain one-pixel lines). */
    SetLineStyles(show: {weights?: boolean, types?: boolean}): void
    GetLineStyles(): {weights: boolean, types: boolean}
    /** Draw entities on top of the drawing, built like the drawing itself; `color` (RGB)
     *  overrides their colors. Remove the returned group with RemoveOverlay().
     */
    AddEntityOverlay(entities: ParsedDxfEntity[],
                     options?: {color?: number | null, renderOrder?: number}): Promise<THREE.Group>
    RemoveOverlay(group: THREE.Group | null): void
    Subscribe(eventName: EventName, eventHandler: (event: any) => void): void
    Unsubscribe(eventName: EventName, eventHandler: (event: any) => void): void
    /** Scene coordinates of a point on the canvas. Add GetOrigin() for drawing coordinates. */
    CanvasToSceneCoord(x: number, y: number): {x: number, y: number}
    /** Canvas coordinates of a point in the scene; may lie outside the canvas. */
    SceneToCanvasCoord(x: number, y: number): {x: number, y: number}
}

export declare namespace DxfViewer {
    export function SetupWorker(): void

    /** Severity of a `message` event. */
    export const MessageLevel: {
        readonly INFO: "info",
        readonly WARN: "warn",
        readonly ERROR: "error"
    }

    /** Default value for each member of DxfViewerOptions. */
    export const DefaultOptions: DxfViewerOptions
}

/** Fetches and parses a DXF file. */
export declare class DxfFetcher {
    constructor(url: string, encoding?: string)
    /** `totalSize` is null for the "parse" phase, and zero when the server sends no
     * Content-Length.
     */
    Fetch(progressCbk?: ((phase: "fetch" | "parse", receivedSize: number,
                          totalSize: number | null) => void) | null): Promise<ParsedDxf>
}

export type PatternLineDef = {
    angle: number
    base?: THREE.Vector2
    offset: THREE.Vector2
    dashes?: number[]
}

export declare class Pattern {
    constructor(lines: PatternLineDef[], name?: string | null, offsetInLineSpace?: boolean)

    readonly name: string | null

    /** Whether this definition has the shape QCAD writes into every hatch it exports: one solid
     * line at 45 degrees, whatever the pattern the entity names.
     */
    readonly isQcadDefault: boolean

    static ParsePatFile(content: string): Pattern

    /** Whether this pattern cannot be the same as `named`, comparing only what an embedded
     * definition preserves: line count, line angles and dash signs.
     */
    ContradictsNamedPattern(named: Pattern): boolean
}

export function RegisterPattern(pattern: Pattern, isMetric?: boolean): void

export function LookupPattern(name: string, isMetric?: boolean): Pattern | null
