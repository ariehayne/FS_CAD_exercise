// The editor's state: the steps done so far and those undone (for redo). A
// step is one command, or a group of them that is undone at once (deleting
// a box of entities). Everything shown is derived from the original entities
// and `done`, so undo is just dropping the last step, and the same commands
// are sent on save.

import {
  applyCommands,
  type DxfDocumentJson,
  type DxfEntity,
  type EditCommand,
  type EditResult,
  type NewDimensionContext,
} from "@cad/dxf-core";

export type Step = EditCommand | readonly EditCommand[];

export interface History {
  done: readonly Step[];
  undone: readonly Step[];
}

const isGroup = (s: Step): s is readonly EditCommand[] => Array.isArray(s);

/** The commands of the steps, in order. */
export function commandsOf(steps: readonly Step[]): EditCommand[] {
  return steps.flatMap((s) => (isGroup(s) ? [...s] : [s]));
}

/** All commands of a history, the undone ones in the order redo would apply them. */
export function allCommands(h: History): EditCommand[] {
  return [...commandsOf(h.done), ...commandsOf([...h.undone].reverse())];
}

export const emptyHistory: History = { done: [], undone: [] };

/** Adds a step. Throws EditError when it cannot apply, leaving the history as it was. */
export function push(
  h: History,
  original: readonly DxfEntity[],
  step: Step,
  ctx?: NewDimensionContext,
): History {
  const done = [...h.done, step];
  applyCommands(original, commandsOf(done), ctx);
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
  done: readonly Step[],
  ctx?: NewDimensionContext,
): Edited {
  const changed = applyCommands(original, commandsOf(done), ctx);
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
