// An edited entity in the viewer's own format, so the viewer can draw it
// exactly like the original (same scene code, fonts, colors).
//
// The viewer's parser and dxf-core read the same file; this copies the
// viewer's parsed entity and sets the properties the editor can change from
// dxf-core's edited entity. Everything else (style, alignment, color, ...) is
// left as the viewer parsed it.

import type { DxfEntity, Vec2 } from "@cad/dxf-core";
import type { ParsedDxfEntity } from "dxf-viewer";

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
      break; // only its layer can be edited
  }
  return v;
}
