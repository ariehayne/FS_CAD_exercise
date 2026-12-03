// Keeps the viewer's picture in step with the editor's state, using the
// fork's single-entity API:
//  - an edited entity's original geometry is hidden and the entity is drawn
//    again, as it is now, in an overlay; a deleted one is only hidden;
//  - the hovered and the selected entity are drawn again on top, in one color;
//  - while dragging, those overlays are shifted instead of rebuilt.
//
// Overlays are built asynchronously (fonts may load), so each slot keeps a
// generation number and drops results that arrive after a newer request. A
// slot's old overlay stays until its new one is ready, so nothing flickers.

import type { Group } from "three";
import type { DxfEntity, EditResult, Vec2 } from "@cad/dxf-core";
import type { DxfViewer, ParsedDxfEntity } from "dxf-viewer";

export const HOVER_COLOR = 0x4fc3f7;
export const SELECT_COLOR = 0xffb300;

interface Slot {
  key: string;
  generation: number;
  group: Group | null;
}

export class SceneSync {
  private readonly slots = new Map<string, Slot>();
  /** Lines of the entities this hid, by handle. */
  private readonly hidden = new Map<string, number>();
  private drag: { handle: string; line: number } | null = null;
  private disposed = false;
  private changed: EditResult = new Map();

  /** Called when an edited entity's overlay has been replaced, e.g. to read its text box again. */
  onEditDrawn: (() => void) | null = null;

  /**
   * @param draw The viewer entities to draw `e` with; `edited` when it differs
   *  from the file (a dimension is then drawn from its layout, not its block).
   */
  constructor(
    private readonly viewer: DxfViewer,
    private readonly draw: (e: DxfEntity, edited: boolean) => ParsedDxfEntity[] | null,
  ) {}

  /** The box an edited text entity is drawn in, from its overlay; null until that is built. */
  editedTextBox(handle: string, line: number): Vec2[] | null {
    const boxes = this.slots.get(`edit:${handle}`)?.group?.userData.textBoxes as
      Map<number, Vec2[]> | undefined;
    return boxes?.get(line) ?? null;
  }

  /** Shows the edits: `changed` is the full set of touched entities. */
  setEdited(changed: EditResult, lineOf: (handle: string) => number | undefined): void {
    this.changed = changed;
    for (const [handle, line] of this.hidden) {
      if (!changed.has(handle) && this.drag?.handle !== handle) {
        this.viewer.SetEntityHidden(line, false);
        this.hidden.delete(handle);
      }
    }
    for (const key of this.slots.keys()) {
      const handle = key.slice("edit:".length);
      if (key.startsWith("edit:") && !changed.get(handle)) this.setSlot(key, null, null);
    }
    for (const [handle, e] of changed) {
      const line = lineOf(handle);
      // An added entity: nothing in the file to hide.
      if (line === undefined) {
        this.setSlot(`edit:${handle}`, e, null);
        continue;
      }
      if (!this.hidden.has(handle)) {
        this.viewer.SetEntityHidden(line, true);
        this.hidden.set(handle, line);
      }
      this.setSlot(`edit:${handle}`, e, null);
    }
  }

  /** Draws a dimension being added (or nothing), as it will be drawn. */
  setPreview(e: DxfEntity | null): void {
    this.setSlot("preview", e, null);
  }

  /** Draws `e` (or nothing) in the hover or selection color. */
  setHighlight(kind: "hover" | "select", e: DxfEntity | null): void {
    this.setSlot(kind, e, kind === "hover" ? HOVER_COLOR : SELECT_COLOR);
  }

  /** Shifts an entity's overlays by `d` while it is dragged; its original is hidden meanwhile. */
  dragTo(e: DxfEntity, d: Vec2): void {
    if (!this.drag) {
      this.drag = { handle: e.handle, line: e.line };
      // SetEntityHidden does nothing when the edits already hide it.
      this.viewer.SetEntityHidden(e.line, true);
    }
    this.shift(e.handle, d);
  }

  /** Puts a dragged entity back where it was. */
  cancelDrag(): void {
    if (!this.drag) return;
    const { handle, line } = this.drag;
    this.drag = null;
    // Shown again unless the edits (as they are now, not when the drag began) hide it.
    if (!this.changed.has(handle)) {
      this.hidden.delete(handle);
      this.viewer.SetEntityHidden(line, false);
    }
    this.shift(handle, { x: 0, y: 0 });
  }

  /**
   * Ends a drag whose move the caller is about to apply: the shifted overlays
   * stay until setEdited/setHighlight replace them with the moved entity.
   */
  commitDrag(): void {
    this.drag = null;
  }

  private shift(handle: string, d: Vec2): void {
    for (const key of ["select", "hover", `edit:${handle}`]) {
      this.slots.get(key)?.group?.position.set(d.x, d.y, 0);
    }
    this.viewer.Render();
  }

  dispose(): void {
    this.disposed = true;
    for (const slot of this.slots.values()) this.viewer.RemoveOverlay(slot.group);
    this.slots.clear();
  }

  private setSlot(key: string, e: DxfEntity | null, color: number | null): void {
    const slot = this.slots.get(key) ?? { key: "", generation: 0, group: null };
    this.slots.set(key, slot);
    const edited = e !== null && (key.startsWith("edit:") || this.changed.has(e.handle));
    const items = e ? this.draw(e, edited) : null;
    const want = e && items ? JSON.stringify([e, edited]) : "";
    if (want === slot.key) return;
    slot.key = want;
    const generation = ++slot.generation;
    if (!e || !items) {
      this.viewer.RemoveOverlay(slot.group);
      slot.group = null;
      return;
    }
    const renderOrder = key === "select" ? 3 : key === "hover" || key === "preview" ? 2 : 1;
    this.viewer
      .AddEntityOverlay(items, { color, renderOrder })
      .then((group) => {
        if (this.disposed || generation !== slot.generation) {
          this.viewer.RemoveOverlay(group);
          return;
        }
        this.viewer.RemoveOverlay(slot.group);
        slot.group = group;
        if (key.startsWith("edit:")) this.onEditDrawn?.();
      })
      .catch((err: unknown) => console.error("Could not draw the edited entity", err));
  }
}
