// Marks on the selected entity, drawn in screen space over the canvas: grips
// at its key points, and an outline around text (as drawn, when the viewer
// measured it). Follows pan and zoom.

import { useEffect, useReducer } from "react";
import { keyPoints, outline, type DxfEntity, type TextOutline, type Vec2 } from "@cad/dxf-core";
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
