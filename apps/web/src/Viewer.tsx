// The drawing canvas: the dxf-viewer fork in a div. Wheel zooms toward the
// cursor, dragging pans (the viewer's own controls). Children are laid over
// the canvas (the editor's grips and outlines).

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Color } from "three";
import { DxfViewer } from "dxf-viewer";
import { FONT_URLS } from "./fonts";

export interface ViewerHandle {
  /** Zoom to show the whole drawing. */
  fit(): void;
}

interface Props {
  url: string;
  /** Text encoding of the file, as dxf-core determined it (e.g. windows-1255). */
  encoding: string;
  /** Draw lineweights and linetype dash patterns (both off: plain one-pixel lines). */
  lineWeights: boolean;
  lineTypes: boolean;
  /** Called with the viewer once the drawing is shown, and with null when it goes away. */
  onReady?: (viewer: DxfViewer | null) => void;
  children?: ReactNode;
}

const createWorker = () =>
  new Worker(new URL("./dxfWorker.ts", import.meta.url), { type: "module" });

export const Viewer = forwardRef<ViewerHandle, Props>(function Viewer(
  { url, encoding, lineWeights, lineTypes, onReady, children },
  ref,
) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<DxfViewer | null>(null);
  const [progress, setProgress] = useState<string | null>("Loading…");
  const [error, setError] = useState<string | null>(null);
  // Read through a ref so a new callback does not reload the drawing.
  const ready = useRef(onReady);
  ready.current = onReady;
  // The settings a new viewer starts with; later changes apply without reloading.
  const lineStyles = useRef({ weights: lineWeights, types: lineTypes });
  lineStyles.current = { weights: lineWeights, types: lineTypes };

  useImperativeHandle(ref, () => ({
    fit() {
      const v = viewer.current;
      const bounds = v?.GetBounds();
      if (!v || !bounds) return;
      const origin = v.GetOrigin();
      v.FitView(
        bounds.minX - origin.x,
        bounds.maxX - origin.x,
        bounds.minY - origin.y,
        bounds.maxY - origin.y,
      );
    },
  }));

  useEffect(() => {
    const v = new DxfViewer(container.current!, {
      autoResize: true,
      clearColor: new Color("#1e1e1e"),
      colorCorrection: true, // keeps dark entity colors visible on the dark background
      fileEncoding: encoding,
      // Model space only, as in dxf-core (which leaves paper space out).
      sceneOptions: { suppressPaperSpace: true },
      // Keep the parsed file: edited entities are drawn again from it.
      retainParsedDxf: true,
      lineWeights: lineStyles.current.weights,
      lineTypes: lineStyles.current.types,
    });
    viewer.current = v;
    let cancelled = false;
    setError(null);
    setProgress("Loading…");
    v.Load({
      url,
      fonts: FONT_URLS,
      workerFactory: createWorker,
      progressCbk: (phase, size, total) =>
        setProgress(
          phase === "fetch" && total
            ? `Downloading ${Math.round((100 * size) / total)}%`
            : `${phase}…`,
        ),
    })
      .then(() => {
        if (cancelled) return;
        setProgress(null);
        ready.current?.(v);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setProgress(null);
        // A failure of the worker itself arrives as an ErrorEvent, not an Error.
        setError(err instanceof ErrorEvent ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      viewer.current = null;
      ready.current?.(null);
      // Destroy() does not release the WebGL context; browsers allow only ~16
      // at a time, and every drawing opened would hold one until GC.
      v.GetRenderer()?.forceContextLoss();
      v.Destroy();
      // Destroy() frees the renderer but leaves its canvas in the page, where it
      // would cover the next viewer's (React mounts effects twice in development).
      v.GetCanvas()?.remove();
    };
  }, [url, encoding]);

  useEffect(() => {
    viewer.current?.SetLineStyles({ weights: lineWeights, types: lineTypes });
  }, [lineWeights, lineTypes]);

  return (
    <div className="viewer">
      <div className="viewer-canvas" ref={container} />
      {children}
      {progress && <div className="viewer-status">{progress}</div>}
      {error && <div className="viewer-status error">Could not show the drawing: {error}</div>}
    </div>
  );
});
