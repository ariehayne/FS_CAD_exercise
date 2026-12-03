// The editor's state: the commands done so far and those undone (for redo).
// Everything shown is derived from the original entities and `done`, so undo
// is just dropping the last command, and the same list is sent on save.

import {
  applyCommands,
  type DxfDocumentJson,
  type DxfEntity,
  type EditCommand,
  type EditResult,
  type NewDimensionContext,
} from "@cad/dxf-core";

export interface History {
  done: readonly EditCommand[];
  undone: readonly EditCommand[];
}

export const emptyHistory: History = { done: [], undone: [] };

/** Adds a command. Throws EditError when it cannot apply, leaving the history as it was. */
export function push(
  h: History,
  original: readonly DxfEntity[],
  cmd: EditCommand,
  ctx?: NewDimensionContext,
): History {
  const done = [...h.done, cmd];
  applyCommands(original, done, ctx);
  return { done, undone: [] };
}

export function undo(h: History): History {
  const last = h.done.at(-1);
  return last ? { done: h.done.slice(0, -1), undone: [...h.undone, last] } : h;
}

export function redo(h: History): History {
  const next = h.undone.at(-1);
  return next ? { done: [...h.done, next], undone: h.undone.slice(0, -1) } : h;
}

export interface Edited {
  /** The entities as they are now, in drawing order, without deleted ones; added ones last. */
  entities: DxfEntity[];
  /** Touched handles: the entity as it is now, or null when deleted. */
  changed: EditResult;
}

export function edited(
  original: readonly DxfEntity[],
  done: readonly EditCommand[],
  ctx?: NewDimensionContext,
): Edited {
  const changed = applyCommands(original, done, ctx);
  const entities: DxfEntity[] = [];
  const handles = new Set<string>();
  for (const e of original) {
    handles.add(e.handle);
    const now = changed.has(e.handle) ? changed.get(e.handle) : e;
    if (now) entities.push(now);
  }
  for (const [handle, e] of changed) if (e && !handles.has(handle)) entities.push(e);
  return { entities, changed };
}

/** Entities that are drawn: not on a frozen layer or one switched off. */
export function visibleEntities(doc: DxfDocumentJson, entities: readonly DxfEntity[]): DxfEntity[] {
  const hidden = new Set(doc.layers.filter((l) => l.frozen || l.color < 0).map((l) => l.name));
  return hidden.size === 0 ? [...entities] : entities.filter((e) => !hidden.has(e.layer));
}
