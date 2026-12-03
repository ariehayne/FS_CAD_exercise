// Mouse input on the drawing, on top of the viewer's own pan and zoom:
//  - moving the mouse hovers the entity under it (within PICK_PIXELS);
//  - a click (press and release without moving) selects it, or clears;
//  - pressing on a draggable entity drags it instead of panning the view.
//    Escape during a drag puts it back;
//  - Shift and drag draws a selection box: left to right a window, right to
//    left a crossing box (as in AutoCAD); Shift and click adds or removes.
// Positions are passed in drawing coordinates.

import { useEffect, useRef } from "react";
import type { DxfEntity, Vec2 } from "@cad/dxf-core";
import type { DxfViewer } from "dxf-viewer";

/** How far from an entity the cursor may be and still pick it, in screen pixels. */
export const PICK_PIXELS = 6;
/** Movement below this many pixels between press and release is a click. */
const CLICK_PIXELS = 3;

export interface PointerHandlers {
  /** The entity under p, or null. */
  pick(p: Vec2, tolerance: number): DxfEntity | null;
  hover(e: DxfEntity | null): void;
  /** A click on `e` (or on nothing); `toggle` with Shift held. */
  click(e: DxfEntity | null, toggle: boolean): void;
  /** The selection box being drawn, in canvas pixels; null when it ends. */
  boxing?(rect: SelectBox | null): void;
  /** A selection box from a to b was drawn: a crossing one when drawn right to left. */
  box?(a: Vec2, b: Vec2, crossing: boolean): void;
  /** The entity a press at p would drag, or null to pan. */
  dragTarget?(p: Vec2, tolerance: number): DxfEntity | null;
  /** The drag moved `e` by d so far: from where it was pressed to where the cursor is. */
  drag?(e: DxfEntity, d: Vec2, at: DragAt): void;
  /** The drag ended: moved by d, or cancelled (null). */
  drop?(e: DxfEntity, d: Vec2 | null, at: DragAt): void;
  /**
   * A tool that takes points (adding a dimension): while set, moves and
   * clicks go to it instead of hovering and selecting, and nothing is dragged.
   */
  tool?: {
    move(p: Vec2, tolerance: number): void;
    click(p: Vec2, tolerance: number): void;
  } | null;
}

/** A selection box on the canvas, in pixels from its top left corner. */
export interface SelectBox {
  x: number;
  y: number;
  width: number;
  height: number;
  crossing: boolean;
}

/** Where a drag was pressed and where the cursor is, with the pick tolerance (for snapping). */
export interface DragAt {
  from: Vec2;
  to: Vec2;
  tolerance: number;
}

export function useCanvasPointer(viewer: DxfViewer | null, handlers: PointerHandlers): void {
  const h = useRef(handlers);
  useEffect(() => {
    h.current = handlers;
  });

  useEffect(() => {
    if (!viewer) return;
    const canvas = viewer.GetCanvas();
    const container = canvas.parentElement!;

    const toDrawing = (ev: PointerEvent): Vec2 => {
      const r = canvas.getBoundingClientRect();
      const s = viewer.CanvasToSceneCoord(ev.clientX - r.left, ev.clientY - r.top);
      const o = viewer.GetOrigin();
      return { x: s.x + o.x, y: s.y + o.y };
    };
    /** PICK_PIXELS in drawing units at the current zoom. */
    const tolerance = () =>
      Math.abs(viewer.CanvasToSceneCoord(PICK_PIXELS, 0).x - viewer.CanvasToSceneCoord(0, 0).x);
    const setPanning = (on: boolean) => {
      const controls = viewer.GetControls();
      if (controls) controls.enabled = on;
    };

    let press: {
      id: number;
      x: number;
      y: number;
      at: Vec2;
      target: DxfEntity | null;
      moved: boolean;
      /** Drawing a selection box. */
      box: boolean;
    } | null = null;
    let hoverFrame = 0;

    const endDrag = (to: Vec2 | null) => {
      if (!press?.target) return;
      setPanning(true);
      if (canvas.hasPointerCapture(press.id)) canvas.releasePointerCapture(press.id);
      const d = to && { x: to.x - press.at.x, y: to.y - press.at.y };
      const at = { from: press.at, to: to ?? press.at, tolerance: tolerance() };
      if (press.moved || !d) h.current.drop?.(press.target, d, at);
    };

    const endBox = () => {
      if (!press?.box) return;
      setPanning(true);
      if (canvas.hasPointerCapture(press.id)) canvas.releasePointerCapture(press.id);
      h.current.boxing?.(null);
    };

    // Capture phase on the container: runs before the viewer's controls see the press.
    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || ev.target !== canvas) return;
      const at = toDrawing(ev);
      const box = ev.shiftKey && !h.current.tool && !!h.current.box;
      const target =
        h.current.tool || box ? null : (h.current.dragTarget?.(at, tolerance()) ?? null);
      press = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, at, target, moved: false, box };
      if (box) {
        setPanning(false);
        canvas.setPointerCapture(ev.pointerId);
        h.current.hover(null);
      } else if (target) {
        setPanning(false);
        canvas.setPointerCapture(ev.pointerId);
        h.current.hover(null);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (press && ev.pointerId === press.id) {
        press.moved ||= Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > CLICK_PIXELS;
        if (press.box && press.moved) {
          const r = canvas.getBoundingClientRect();
          h.current.boxing?.({
            x: Math.min(press.x, ev.clientX) - r.left,
            y: Math.min(press.y, ev.clientY) - r.top,
            width: Math.abs(ev.clientX - press.x),
            height: Math.abs(ev.clientY - press.y),
            crossing: ev.clientX < press.x,
          });
        }
        if (press.target && press.moved) {
          const p = toDrawing(ev);
          h.current.drag?.(
            press.target,
            { x: p.x - press.at.x, y: p.y - press.at.y },
            { from: press.at, to: p, tolerance: tolerance() },
          );
        }
        return; // no hovering while panning or dragging
      }
      cancelAnimationFrame(hoverFrame);
      hoverFrame = requestAnimationFrame(() => {
        const p = toDrawing(ev);
        if (h.current.tool) h.current.tool.move(p, tolerance());
        else h.current.hover(h.current.pick(p, tolerance()));
      });
    };

    const onUp = (ev: PointerEvent) => {
      if (!press || ev.pointerId !== press.id) return;
      const p = toDrawing(ev);
      if (press.box) {
        endBox();
        if (press.moved) h.current.box?.(press.at, p, ev.clientX < press.x);
      }
      if (press.target) endDrag(p);
      if (!press.moved && press.target && !ev.shiftKey) {
        // A click on what can be dragged (a grip, maybe off the entity's line): it stays selected.
        h.current.click(press.target, false);
      } else if (!press.moved) {
        if (h.current.tool) h.current.tool.click(p, tolerance());
        else h.current.click(h.current.pick(p, tolerance()), ev.shiftKey);
      }
      press = null;
    };

    const onCancel = (ev: PointerEvent) => {
      if (!press || ev.pointerId !== press.id) return;
      if (press.box) endBox();
      endDrag(null);
      press = null;
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !(press?.target || press?.box)) return;
      ev.stopImmediatePropagation(); // the page's Escape would clear the selection
      if (press.box) endBox();
      endDrag(null);
      press = null;
    };

    const onLeave = () => {
      cancelAnimationFrame(hoverFrame);
      if (!press) h.current.hover(null);
    };

    container.addEventListener("pointerdown", onDown, { capture: true });
    canvas.addEventListener("pointermove", onMove);
    // On the window: a pan released outside the canvas must end the press too.
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("pointerleave", onLeave);
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      cancelAnimationFrame(hoverFrame);
      container.removeEventListener("pointerdown", onDown, { capture: true });
      canvas.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [viewer]);
}
