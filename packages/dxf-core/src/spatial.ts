// A grid over the drawing, so that picking and snapping look only at the
// entities near the cursor instead of all of them (100,000 lines: from about
// 35 ms per mouse move to well under one). Lines, circles and arcs go into
// the cells their extents cover; text and dimensions, whose drawn box may
// differ from any estimate, and entities in an OCS are always returned, as
// are entities that cover very many cells. Results keep drawing order, which
// picking relies on (the entity drawn last wins a tie).

import type { DxfEntity, Vec2 } from "./model";

export interface EntityIndex {
  /** The entities that may lie within `radius` of p, in drawing order. */
  near(p: Vec2, radius: number): DxfEntity[];
}

/** Entities that cover more cells than this are always returned instead. */
const MAX_CELLS = 256;

interface Extents {
  lo: Vec2;
  hi: Vec2;
}

function extents(e: DxfEntity): Extents | null {
  if (e.extrusion) return null;
  switch (e.type) {
    case "LINE":
      return {
        lo: { x: Math.min(e.start.x, e.end.x), y: Math.min(e.start.y, e.end.y) },
        hi: { x: Math.max(e.start.x, e.end.x), y: Math.max(e.start.y, e.end.y) },
      };
    case "CIRCLE":
    case "ARC":
      // An arc's whole circle: a little more than needed, never less.
      return {
        lo: { x: e.center.x - e.radius, y: e.center.y - e.radius },
        hi: { x: e.center.x + e.radius, y: e.center.y + e.radius },
      };
    default:
      return null;
  }
}

export function entityIndex(entities: readonly DxfEntity[]): EntityIndex {
  const boxes = entities.map(extents);
  const indexed = boxes.filter((b): b is Extents => b !== null);
  if (indexed.length < 64) return { near: () => [...entities] };

  // Cells about the size of an average entity, at most a few per entity.
  let lo = { x: Infinity, y: Infinity };
  let hi = { x: -Infinity, y: -Infinity };
  let size = 0;
  for (const b of indexed) {
    lo = { x: Math.min(lo.x, b.lo.x), y: Math.min(lo.y, b.lo.y) };
    hi = { x: Math.max(hi.x, b.hi.x), y: Math.max(hi.y, b.hi.y) };
    size += Math.max(b.hi.x - b.lo.x, b.hi.y - b.lo.y);
  }
  const span = Math.max(hi.x - lo.x, hi.y - lo.y, 1e-9);
  const cell = Math.max(size / indexed.length, span / 2048, 1e-9);

  const cells = new Map<string, number[]>();
  const always: number[] = [];
  const key = (i: number, j: number) => `${i},${j}`;
  const col = (x: number) => Math.floor((x - lo.x) / cell);
  const row = (y: number) => Math.floor((y - lo.y) / cell);
  boxes.forEach((b, n) => {
    if (!b || !Number.isFinite(b.lo.x + b.lo.y + b.hi.x + b.hi.y)) return void always.push(n);
    const [i0, i1, j0, j1] = [col(b.lo.x), col(b.hi.x), row(b.lo.y), row(b.hi.y)];
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_CELLS) return void always.push(n);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = key(i, j);
        const list = cells.get(k);
        if (list) list.push(n);
        else cells.set(k, [n]);
      }
    }
  });

  return {
    near(p, radius) {
      const found = new Set<number>(always);
      const [i0, i1, j0, j1] = [
        col(p.x - radius),
        col(p.x + radius),
        row(p.y - radius),
        row(p.y + radius),
      ];
      // A radius covering most of the drawing: everything.
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) return [...entities];
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) for (const n of cells.get(key(i, j)) ?? []) found.add(n);
      }
      return [...found].sort((a, b) => a - b).map((n) => entities[n]!);
    },
  };
}
