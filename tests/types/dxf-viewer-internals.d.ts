// Types for the parts of the dxf-viewer fork (plain JS) that tests use directly.

declare module "dxf-viewer/src/parser/DxfParser.js" {
  export interface ParsedEntity {
    type: string;
    handle?: string | number;
    /** [cad fork] 1-based line of the entity's 0 group code. */
    sourceLine?: number;
    inPaperSpace?: boolean;
  }
  export default class DxfParser {
    parseSync(text: string): { entities: ParsedEntity[] };
  }
}

declare module "dxf-viewer/src/DxfScene.js" {
  export interface SerializedChunk {
    verticesOffset: number;
    verticesSize: number;
    indicesSize: number;
    sourceRanges: Int32Array;
  }
  export interface SerializedBatch {
    key: { blockName: string | null; geometryType: number; lineType: number | null };
    verticesOffset?: number;
    verticesSize?: number;
    transformsSize?: number;
    chunks?: SerializedChunk[];
    sourceRanges?: Int32Array;
  }
  export interface SerializedLineStyle {
    /** 1/100 mm, resolved. */
    lineweight: number;
    /** Line width in drawing units. */
    width: number;
    /** Dash pattern in drawing units; empty for a solid line. */
    pattern: number[];
  }
  export class DxfScene {
    constructor(options: { sceneOptions?: object });
    Build(dxf: unknown, fontFetchers: unknown[]): Promise<void>;
    scene: {
      batches: SerializedBatch[];
      vertices: ArrayBuffer;
      /** Instance transforms, 6 per instance: [a, b, x, c, d, y]. */
      transforms: ArrayBuffer;
      origin: { x: number; y: number } | null;
      bounds: { minX: number; maxX: number; minY: number; maxY: number } | null;
      /** [cad fork] Indexed by a batch key's lineType. */
      lineStyles: SerializedLineStyle[];
      hasMissingChars: boolean;
      /** [cad fork] Characters of the texts which none of the fonts has. */
      missingChars: string[];
      /** [cad fork] [line, x0, y0, ... x3, y3] per top-level text entity. */
      textBoxes: number[][];
    };
  }
}

declare module "dxf-viewer/src/StyledLines.js" {
  export const MAX_PATTERN: number;
  export const PIXELS_PER_MM: number;
  export function SegmentsFromIndexed(vertices: Float32Array, indices: Uint16Array): Float32Array;
  export function SegmentDistances(
    segments: Float32Array,
    sourceRanges: Int32Array | null | undefined,
    unitsPerSegment: number,
  ): Float32Array;
  export function StyleUniforms(style: { lineweight: number; pattern: number[] } | null): {
    halfWidth: { value: number };
    pattern: { value: Float32Array };
    patternCount: { value: number };
    patternLength: { value: number };
  };
}

declare module "opentype.js" {
  const opentype: { parse(buffer: ArrayBuffer): unknown };
  export default opentype;
}

declare module "dxf-viewer/src/Bidi.js" {
  export function HasRtl(text: string): boolean;
  export function ParagraphDirection(text: string): "ltr" | "rtl";
  export function VisualText(text: string): string;
  export function ReorderLine(
    items: string[],
    direction: "ltr" | "rtl",
  ): { order: number[]; mirrored: Map<number, string> };
}

declare module "dxf-viewer/src/ArabicShaping.js" {
  export function ShapeArabic(text: string): string;
}

declare module "dxf-viewer/src/MTextFormatParser.js" {
  export class MTextFormatParser {
    Parse(text: string): void;
    GetContent(): unknown[];
  }
}

declare module "dxf-viewer/src/TextRenderer.js" {
  export interface RenderedEntity {
    vertices: { x: number; y: number }[];
    indices: number[];
  }
  export class TextRenderer {
    constructor(fontFetchers: (() => Promise<unknown>)[], options?: object | null);
    FetchFonts(text: string): Promise<boolean>;
    missingChars: Set<string>;
    _GetCharShape(char: string): { indices: number[] } | null;
    Render(params: object): Iterable<RenderedEntity>;
    RenderMText(params: object): Iterable<RenderedEntity>;
  }
}
