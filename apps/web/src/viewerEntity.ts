// An edited entity in the viewer's own format, so the viewer can draw it
// exactly like the original (same scene code, fonts, colors).
//
// The viewer's parser and dxf-core read the same file; this copies the
// viewer's parsed entity and sets the properties the editor can change from
// dxf-core's edited entity. Everything else (style, alignment, color, ...) is
// left as the viewer parsed it. An entity added in the editor has nothing in
// the file to copy, so it is made from dxf-core's entity alone.

import {
  dimensionLayout,
  dimStyleOf,
  isLaidOut,
  type DimContext,
  type DimensionEntity,
  type DxfEntity,
  type Vec2,
} from "@cad/dxf-core";
import type { DxfViewer, ParsedDxfEntity } from "dxf-viewer";

const DEG = Math.PI / 180;

/** Keeps z (and anything else) from the parsed point, replaces x and y. */
const point = (parsed: { x: number; y: number } | undefined, p: Vec2) => ({
  ...parsed,
  x: p.x,
  y: p.y,
});

export function toViewerEntity(parsed: ParsedDxfEntity, e: DxfEntity): ParsedDxfEntity {
  const v: ParsedDxfEntity = structuredClone(parsed);
  v.layer = e.layer;
  switch (e.type) {
    case "LINE":
      v.vertices = [point(v.vertices?.[0], e.start), point(v.vertices?.[1], e.end)];
      break;
    case "CIRCLE":
      v.center = point(v.center, e.center);
      v.radius = e.radius;
      break;
    case "ARC":
      v.center = point(v.center, e.center);
      v.radius = e.radius;
      // The viewer's parser keeps arc angles in radians.
      v.startAngle = e.startAngle * DEG;
      v.endAngle = e.endAngle * DEG;
      break;
    case "TEXT":
      v.startPoint = point(v.startPoint, e.insert);
      if (e.alignPoint) v.endPoint = point(v.endPoint, e.alignPoint);
      v.textHeight = e.height;
      v.text = e.text;
      break;
    case "MTEXT":
      v.position = point(v.position, e.insert);
      v.height = e.height;
      v.text = e.text;
      break;
    case "DIMENSION":
      break; // drawn from its block; see toViewerEntities
  }
  return v;
}

/** An added LINE, CIRCLE or TEXT in the viewer's format: ByLayer, as it is saved. */
export function newViewerEntity(e: DxfEntity): ParsedDxfEntity | null {
  switch (e.type) {
    case "LINE":
      return { type: "LINE", layer: e.layer, vertices: [at(e.start), at(e.end)] };
    case "CIRCLE":
      return { type: "CIRCLE", layer: e.layer, center: at(e.center), radius: e.radius };
    case "TEXT":
      return {
        type: "TEXT",
        layer: e.layer,
        startPoint: at(e.insert),
        textHeight: e.height,
        rotation: e.rotation,
        styleName: e.style,
        text: e.text,
      };
    default:
      return null;
  }
}

/** What drawing an edited dimension needs from the document. */
export interface DrawContext extends DimContext {
  /** $ACADVER: R12 files get TEXT where later ones get MTEXT, as when saving. */
  version?: string;
}

/**
 * An entity as the viewer's entities to draw. A dimension that was edited or
 * added is drawn from its layout (the block the file has for it is stale, or
 * there is none): the same lines, arrowheads and text saving writes into its
 * new block. Null when there is nothing to draw it from.
 */
export function toViewerEntities(
  parsed: ParsedDxfEntity | null,
  e: DxfEntity,
  ctx: DrawContext,
  edited: boolean,
): ParsedDxfEntity[] | null {
  if (e.type === "DIMENSION" && (edited || !parsed) && isLaidOut(e) && !e.extrusion) {
    return dimensionEntities(parsed, e, ctx);
  }
  if (parsed) return [toViewerEntity(parsed, e)];
  const added = newViewerEntity(e);
  return added ? [added] : null;
}

/** SceneSync's draw function for a viewer: the file's parsed entity, edited as `e` is. */
export function drawWith(viewer: DxfViewer, ctx: DrawContext) {
  return (e: DxfEntity, edited: boolean) =>
    toViewerEntities(e.line > 0 ? viewer.GetParsedEntity(e.line) : null, e, ctx, edited);
}

const at = (p: Vec2) => ({ x: p.x, y: p.y, z: 0 });

function dimensionEntities(
  parsed: ParsedDxfEntity | null,
  d: DimensionEntity,
  ctx: DrawContext,
): ParsedDxfEntity[] | null {
  const layout = dimensionLayout(d, dimStyleOf(ctx, d));
  if (!layout) return null;
  // The dimension's own color and line style, which its block content takes (ByBlock).
  const common: Record<string, unknown> = { layer: d.layer };
  for (const key of ["colorIndex", "color", "lineType", "lineweight", "lineTypeScale"]) {
    if (parsed?.[key] !== undefined) common[key] = parsed[key] as unknown;
  }
  const out: ParsedDxfEntity[] = [];
  for (const [a, b] of [...layout.extensions, ...layout.lines]) {
    out.push({ ...common, type: "LINE", vertices: [at(a), at(b)] });
  }
  for (const [tip, b, c] of layout.arrows) {
    out.push({ ...common, type: "SOLID", points: [at(tip), at(b), at(c), at(c)] });
  }
  const t = layout.text;
  if (t) {
    const r12 = !ctx.version || ctx.version <= "AC1009";
    if (r12) {
      out.push({
        ...common,
        type: "TEXT",
        startPoint: at(t.at),
        endPoint: at(t.at),
        textHeight: t.height,
        rotation: t.rotation,
        text: t.content,
        halign: 1,
        valign: 2,
      });
    } else {
      const rad = (t.rotation * Math.PI) / 180;
      out.push({
        ...common,
        type: "MTEXT",
        position: at(t.at),
        direction: { x: Math.cos(rad), y: Math.sin(rad), z: 0 },
        height: t.height,
        attachmentPoint: 5,
        text: t.content,
      });
    }
  }
  return out;
}
