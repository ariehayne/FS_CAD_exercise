// Mouse input on the drawing, on top of the viewer's own pan and zoom:
//  - moving the mouse hovers the entity under it (within PICK_PIXELS);
//  - a click (press and release without moving) selects it, or clears;
//  - pressing on a draggable entity drags it instead of panning the view.
//    Escape during a drag puts it back.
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
  click(e: DxfEntity | null): void;
  /** The entity a press at p would drag, or null to pan. */
  dragTarget?(p: Vec2, tolerance: number): DxfEntity | null;
  /** The drag moved `e` by d so far. */
  drag?(e: DxfEntity, d: Vec2): void;
  /** The drag ended: moved by d, or cancelled (null). */
  drop?(e: DxfEntity, d: Vec2 | null): void;
  /**
   * A tool that takes points (adding a dimension): while set, moves and
   * clicks go to it instead of hovering and selecting, and nothing is dragged.
   */
  tool?: {
    move(p: Vec2, tolerance: number): void;
    click(p: Vec2, tolerance: number): void;
  } | null;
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
    } | null = null;
    let hoverFrame = 0;

    const endDrag = (d: Vec2 | null) => {
      if (!press?.target) return;
      setPanning(true);
      if (canvas.hasPointerCapture(press.id)) canvas.releasePointerCapture(press.id);
      if (press.moved || !d) h.current.drop?.(press.target, d);
    };

    // Capture phase on the container: runs before the viewer's controls see the press.
    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || ev.target !== canvas) return;
      const at = toDrawing(ev);
      const target = h.current.tool ? null : (h.current.dragTarget?.(at, tolerance()) ?? null);
      press = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, at, target, moved: false };
      if (target) {
        setPanning(false);
        canvas.setPointerCapture(ev.pointerId);
        h.current.hover(null);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (press && ev.pointerId === press.id) {
        press.moved ||= Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > CLICK_PIXELS;
        if (press.target && press.moved) {
          const p = toDrawing(ev);
          h.current.drag?.(press.target, { x: p.x - press.at.x, y: p.y - press.at.y });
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
      if (press.target) endDrag({ x: p.x - press.at.x, y: p.y - press.at.y });
      if (!press.moved) {
        if (h.current.tool) h.current.tool.click(p, tolerance());
        else h.current.click(h.current.pick(p, tolerance()));
      }
      press = null;
    };

    const onCancel = (ev: PointerEvent) => {
      if (!press || ev.pointerId !== press.id) return;
      endDrag(null);
      press = null;
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !press?.target) return;
      ev.stopImmediatePropagation(); // the page's Escape would clear the selection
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
