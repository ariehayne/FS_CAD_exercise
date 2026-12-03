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
    key: { blockName: string | null; geometryType: number };
    verticesOffset?: number;
    verticesSize?: number;
    transformsSize?: number;
    chunks?: SerializedChunk[];
    sourceRanges?: Int32Array;
  }
  export class DxfScene {
    constructor(options: { sceneOptions?: object });
    Build(dxf: unknown, fontFetchers: unknown[]): Promise<void>;
    scene: {
      batches: SerializedBatch[];
      vertices: ArrayBuffer;
      origin: { x: number; y: number } | null;
    };
  }
}
