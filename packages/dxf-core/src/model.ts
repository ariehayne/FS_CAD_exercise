// The JSON model the API returns. Plain data only: no token indices, no bytes.

import type { DimStyle } from "./dimensions";

export interface Vec2 {
  x: number;
  y: number;
}

export interface EntityBase {
  /** Code 5, or a synthetic "L<line>" when the file has none. */
  handle: string;
  /**
   * 1-based line of the entity's 0 group code. The viewer tags what it draws
   * with this line, so the app can find an entity's geometry on screen.
   */
  line: number;
  layer: string;
  /** Code 6; absent means ByLayer. */
  linetype?: string;
  /** Code 370 in 1/100 mm; -1 ByLayer, -2 ByBlock, -3 default; absent means ByLayer. */
  lineweight?: number;
  /** Code 48: this entity's linetype scale; absent means 1. */
  linetypeScale?: number;
  /** Code 62 (ACI colour); absent means ByLayer. */
  color?: number;
  /**
   * Codes 210/220/230 when not (0, 0, 1). CIRCLE, ARC and TEXT coordinates
   * are then in the entity's own coordinate system (OCS), e.g. mirrored for
   * (0, 0, -1); this tool shows them as stored and does not edit their geometry.
   */
  extrusion?: { x: number; y: number; z: number };
}

export interface LineEntity extends EntityBase {
  type: "LINE";
  start: Vec2;
  end: Vec2;
}

export interface CircleEntity extends EntityBase {
  type: "CIRCLE";
  center: Vec2;
  radius: number;
}

export interface ArcEntity extends EntityBase {
  type: "ARC";
  center: Vec2;
  radius: number;
  /** Degrees, counter-clockwise from +X. */
  startAngle: number;
  endAngle: number;
}

export interface TextEntity extends EntityBase {
  type: "TEXT";
  /** Code 10/20: first alignment point (the insertion point for left-aligned text). */
  insert: Vec2;
  /** Code 11/21: second alignment point, used unless halign = valign = 0. */
  alignPoint?: Vec2;
  height: number;
  /** Degrees. */
  rotation: number;
  text: string;
  style: string;
  /** Code 72: 0 left, 1 center, 2 right, 3 aligned, 4 middle, 5 fit. */
  halign: number;
  /** Code 73: 0 baseline, 1 bottom, 2 middle, 3 top. */
  valign: number;
  /** Code 41. */
  widthFactor: number;
  /** Code 51, degrees. */
  oblique: number;
  /** Code 71: 2 backward, 4 upside down (mirrored about the alignment point). */
  generation: number;
}

export interface MTextEntity extends EntityBase {
  type: "MTEXT";
  insert: Vec2;
  /** Code 40: character height. */
  height: number;
  /** Code 41: reference rectangle width (0 = no wrapping). */
  width: number;
  /** Code 71: 1 top-left ... 9 bottom-right. */
  attachment: number;
  /** Degrees, from code 50 or the 11/21 direction vector. */
  rotation: number;
  /** Raw content with formatting codes (\P, \H, {\f...}); codes 3 and 1 joined. */
  text: string;
  style: string;
}

export interface DimensionEntity extends EntityBase {
  type: "DIMENSION";
  /** Code 70 & 7: 0 linear, 1 aligned, 2 angular, 3 diameter, 4 radius, 5 3-point angular, 6 ordinate. */
  dimType: number;
  /** Code 70 as written (includes flag bits such as 32 "block is unique to this dimension"). */
  flags: number;
  /** Code 2: anonymous block holding the drawn geometry, e.g. "*D1". */
  block?: string;
  /** Code 3. */
  style: string;
  /** Code 10/20: definition point (dimension line position). */
  defPoint: Vec2;
  /** Code 11/21: middle of the dimension text. */
  textMidpoint?: Vec2;
  /** Code 13/23, 14/24: the two measured points (linear, aligned). */
  defPoint2?: Vec2;
  defPoint3?: Vec2;
  /** Code 15/25: point on the circle (radius, diameter) or angle vertex. */
  defPoint4?: Vec2;
  /** Code 16/26: arc point (angular). */
  defPoint5?: Vec2;
  /** Code 1: text override; "<>" stands for the measured value, absent or "" means measured value only. */
  text?: string;
  /** Code 42: measurement stored by the writing program. */
  measurement?: number;
  /** Code 50: rotation of a rotated linear dimension, degrees. */
  angle?: number;
  /**
   * The dimension's own style values (XDATA "ACAD" DSTYLE), raw: DIMSTYLE
   * group code -> value, e.g. { "140": "3.5" } for its text height.
   */
  overrides?: Record<string, string>;
}

export type DxfEntity =
  LineEntity | CircleEntity | ArcEntity | TextEntity | MTextEntity | DimensionEntity;

export type EntityType = DxfEntity["type"];

export const SUPPORTED_TYPES: readonly EntityType[] = [
  "LINE",
  "CIRCLE",
  "ARC",
  "TEXT",
  "MTEXT",
  "DIMENSION",
];

export interface Layer {
  name: string;
  /** Code 62; negative means the layer is off. */
  color: number;
  linetype: string;
  /** Code 370; -3 (default) when the file does not set it. */
  lineweight: number;
  /** Code 70 bit 1. */
  frozen: boolean;
}

/** An LTYPE table entry. */
export interface Linetype {
  name: string;
  /** Code 3. */
  description: string;
  /**
   * Code 49 elements in drawing units: dash (> 0), gap (< 0), dot (0).
   * Empty for a continuous line.
   */
  pattern: number[];
  /** Has shape or text elements (code 74 not 0), which this tool draws as gaps. */
  complex: boolean;
}

export interface TextStyle {
  name: string;
  /** Code 3: font file, e.g. "arial.ttf" or "txt.shx". */
  font: string;
  /** Code 4: big font (SHX for Asian text). */
  bigFont: string;
  /** XDATA family name for TrueType fonts, when present. */
  family?: string;
}

export type { DimStyle } from "./dimensions";

export interface DxfWarningJson {
  line?: number;
  handle?: string;
  message: string;
}

export interface DxfDocumentJson {
  /** $ACADVER, e.g. "AC1032". */
  version?: string;
  /** WHATWG label of the text encoding the file uses. */
  encoding: string;
  /** $INSUNITS: 0 unitless, 1 inches, 4 millimetres, 6 metres, ... */
  units?: number;
  /** $LTSCALE: global linetype scale (1 when absent). */
  ltscale: number;
  /** $LWDEFAULT: the default lineweight in 1/100 mm (25 when absent). */
  lwdefault: number;
  layers: Layer[];
  linetypes: Linetype[];
  styles: TextStyle[];
  /** The DIMSTYLE table; variables a style leaves out take the header's $DIM values, then AutoCAD's. */
  dimStyles: DimStyle[];
  /** $DIMSTYLE: the style new dimensions use. */
  dimStyle?: string;
  /** $CLAYER: the layer new entities go on. */
  currentLayer?: string;
  /** $TEXTSTYLE: the style new text uses. */
  textStyle?: string;
  /** $TEXTSIZE: the height new text takes, in drawing units. */
  textSize?: number;
  /** Supported model-space entities, in file order. */
  entities: DxfEntity[];
  /** Entity types in model space that this tool does not handle, with counts. They are kept on save. */
  skipped: Record<string, number>;
  warnings: DxfWarningJson[];
}
