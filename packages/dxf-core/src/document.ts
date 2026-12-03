// Entry point for reading: bytes in, JSON model plus source map out.

import {
  parseDimStyles,
  parseEntities,
  parseLayers,
  parseStyles,
  type EntitySource,
} from "./entities";
import type { DxfDocumentJson } from "./model";
import { parseLinetypes } from "./styles";
import { readStructure, type DxfStructure } from "./structure";

export interface ParsedDxf {
  /** What the API returns. */
  document: DxfDocumentJson;
  /** The file's tokens and records; the writer works on these. */
  structure: DxfStructure;
  /** Handle -> where the entity's values are in the file. */
  sources: Map<string, EntitySource>;
}

export function parseDxf(bytes: Uint8Array): ParsedDxf {
  const structure = readStructure(bytes);
  // Structure warnings first, then table and entity warnings, in file order.
  const warnings = [...structure.warnings];
  const layers = parseLayers(structure, warnings);
  const linetypes = parseLinetypes(structure, warnings);
  const styles = parseStyles(structure, warnings);
  const dimStyles = parseDimStyles(structure, warnings);
  const { entities, sources, skipped } = parseEntities(structure, warnings);

  const header = (name: string) => structure.header.get(name)?.[0]?.value.trim();
  const units = Number(header("$INSUNITS"));
  const number = (name: string, fallback: number) => {
    const raw = header(name);
    const n = Number(raw);
    return raw && Number.isFinite(n) ? n : fallback;
  };
  const document: DxfDocumentJson = {
    encoding: structure.encoding,
    ltscale: number("$LTSCALE", 1),
    lwdefault: number("$LWDEFAULT", 25),
    layers,
    linetypes,
    styles,
    dimStyles,
    entities,
    skipped,
    warnings,
  };
  const version = header("$ACADVER");
  if (version) document.version = version;
  const dimStyle = header("$DIMSTYLE");
  if (dimStyle) document.dimStyle = dimStyle;
  const layer = header("$CLAYER");
  if (layer) document.currentLayer = layer;
  if (Number.isInteger(units)) document.units = units;
  return { document, structure, sources };
}
