// Snapping: the point of an entity a click means, when it is near one. The
// points are those dimensions attach to (see dimensionEdits.anchorPoints), so
// a dimension placed on snapped points follows those entities.

import { anchorPoints } from "./dimensionEdits";
import type { DxfEntity, Vec2 } from "./model";

export type SnapKind = "end" | "mid" | "center";

export interface Snap {
  point: Vec2;
  kind: SnapKind;
  /** The entity the point belongs to. */
  handle: string;
}

const KIND: Record<string, SnapKind> = { start: "end", end: "end", mid: "mid", center: "center" };

/** The snap point nearest to p within `tolerance`, or null. Ends win over centers at equal distance. */
export function nearestSnap(
  entities: readonly DxfEntity[],
  p: Vec2,
  tolerance: number,
): Snap | null {
  let best: Snap | null = null;
  let bestDistance = tolerance;
  for (const e of entities) {
    for (const [key, q] of Object.entries(anchorPoints(e))) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bestDistance || (d === bestDistance && best?.kind === "center")) {
        best = { point: q, kind: KIND[key] ?? "end", handle: e.handle };
        bestDistance = d;
      }
    }
  }
  return best;
}
