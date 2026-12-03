// Shared DXF code used by both the server and the web app.
export { parseDxf, type ParsedDxf } from "./document";
export {
  applyCommands,
  EDITABLE,
  EditError,
  type EditCommand,
  type EditContext,
  type EditResult,
  type NewDimension,
  type NewEntity,
} from "./commands";
export { type NewDimensionContext } from "./dimensionEdits";
export { saveDxf } from "./save";
export type * from "./model";
export { SUPPORTED_TYPES } from "./model";
export type { DxfWarning } from "./tokenizer";
export {
  distanceTo,
  distanceToPolygon,
  entitiesInBox,
  keyPoints,
  outline,
  pick,
  type TextOutline,
} from "./pick";
export { lineStyle, mmPerUnit, LW_BYBLOCK, LW_BYLAYER, LW_DEFAULT, type LineStyle } from "./styles";
export {
  defaultTextMidpoint,
  dimensionLayout,
  dimensionText,
  dimStyleOf,
  isLaidOut,
  measure,
  measuredText,
  plainText,
  textCorners,
  type DimContext,
  type DimLayout,
  type DimText,
} from "./dimensions";
export { nearestSnap, type Snap, type SnapKind } from "./snap";
export { entityIndex, type EntityIndex } from "./spatial";
