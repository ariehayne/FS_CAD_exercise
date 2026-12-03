// Marks drawn in screen space over the canvas, following pan and zoom: on the
// selected entity, grips at its key points and an outline around text (as
// drawn, when the viewer measured it); for a dimension tool, its points and
// the snap under the cursor.

import { useEffect, useReducer } from "react";
import {
  keyPoints,
  outline,
  type DxfEntity,
  type Snap,
  type TextOutline,
  type Vec2,
} from "@cad/dxf-core";
import type { DxfViewer } from "dxf-viewer";

const GRIP = 7;

interface Props {
  viewer: DxfViewer;
  entity: DxfEntity;
  /** Drag offset in drawing units. */
  offset?: Vec2 | null;
  color: string;
  textOutline?: TextOutline;
}

export function SelectionMarks({ viewer, entity, offset, color, textOutline }: Props) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    viewer.Subscribe("viewChanged", redraw);
    return () => viewer.Unsubscribe("viewChanged", redraw);
  }, [viewer]);

  const o = viewer.GetOrigin();
  const dx = (offset?.x ?? 0) - o.x;
  const dy = (offset?.y ?? 0) - o.y;
  const screen = (p: Vec2) => viewer.SceneToCanvasCoord(p.x + dx, p.y + dy);
  const box = outline(entity, textOutline)?.map(screen);

  return (
    <svg className="viewer-marks" aria-hidden="true">
      {box && (
        <polygon
          points={box.map((p) => `${p.x},${p.y}`).join(" ")}
          fill="none"
          stroke={color}
          strokeDasharray="4 3"
        />
      )}
      {keyPoints(entity)
        .map(screen)
        .map((p, i) => (
          <rect
            key={i}
            x={p.x - GRIP / 2}
            y={p.y - GRIP / 2}
            width={GRIP}
            height={GRIP}
            fill={color}
            stroke="#000"
          />
        ))}
    </svg>
  );
}

/** What a dimension tool shows: the points picked so far and the snap under the cursor. */
export function ToolMarks({
  viewer,
  points,
  snap,
  color,
}: {
  viewer: DxfViewer;
  points: Vec2[];
  snap: Snap | null;
  color: string;
}) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    viewer.Subscribe("viewChanged", redraw);
    return () => viewer.Unsubscribe("viewChanged", redraw);
  }, [viewer]);
  const o = viewer.GetOrigin();
  const screen = (p: Vec2) => viewer.SceneToCanvasCoord(p.x - o.x, p.y - o.y);
  const s = snap && screen(snap.point);
  const r = 6;
  return (
    <svg className="viewer-marks" aria-hidden="true">
      {points.map(screen).map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={3} fill={color} />
      ))}
      {s && snap && (
        <g stroke={color} strokeWidth={2} fill="none">
          {snap.kind === "end" && <rect x={s.x - r} y={s.y - r} width={2 * r} height={2 * r} />}
          {snap.kind === "center" && <circle cx={s.x} cy={s.y} r={r} />}
          {snap.kind === "intersection" && (
            <path
              d={`M${s.x - r},${s.y - r}L${s.x + r},${s.y + r}M${s.x - r},${s.y + r}L${s.x + r},${s.y - r}`}
            />
          )}
          {snap.kind === "mid" && (
            <polygon points={`${s.x},${s.y - r} ${s.x + r},${s.y + r} ${s.x - r},${s.y + r}`} />
          )}
        </g>
      )}
    </svg>
  );
}
