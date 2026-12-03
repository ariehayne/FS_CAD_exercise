// One drawing: toolbar, canvas and side panel. Hover and click pick entities
// on the canvas; the selected one is shown in the panel, where it can be
// edited. A selected entity can be dragged to move it. Every edit is a
// command in the history, so it can be undone.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  distanceTo,
  EditError,
  lineStyle,
  pick,
  type DxfDocumentJson,
  type EditCommand,
  type Vec2,
} from "@cad/dxf-core";
import type { DxfViewer } from "dxf-viewer";
import { fileUrl, getDocument, getDrawing, saveDrawing, type DrawingMeta } from "./api";
import { edited, emptyHistory, push, redo, undo, visibleEntities, type History } from "./edits";
import { PropertiesPanel } from "./PropertiesPanel";
import { SceneSync, SELECT_COLOR } from "./sceneSync";
import { SelectionMarks } from "./SelectionMarks";
import { useCanvasPointer } from "./useCanvasPointer";
import { Viewer, type ViewerHandle } from "./Viewer";

const cssColor = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;

export function DrawingPage({ id, onClose }: { id: string; onClose: () => void }) {
  const [meta, setMeta] = useState<DrawingMeta | null>(null);
  const [doc, setDoc] = useState<DxfDocumentJson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const viewerRef = useRef<ViewerHandle>(null);
  const [lineWeights, setLineWeights] = useState(true);
  const [lineTypes, setLineTypes] = useState(true);

  useEffect(() => {
    Promise.all([getDrawing(id), getDocument(id)])
      .then(([m, d]) => {
        setMeta(m);
        setDoc(d);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  const skipped = doc ? Object.entries(doc.skipped) : [];
  return (
    <div className="drawing">
      <header className="toolbar">
        <button type="button" onClick={onClose}>
          ← Drawings
        </button>
        <strong>
          <bdi>{meta?.name ?? "…"}</bdi>
        </strong>
        <button type="button" onClick={() => viewerRef.current?.fit()} disabled={!doc}>
          Fit to drawing
        </button>
        <label className="toggle" title="Draw lines with their lineweights">
          <input
            type="checkbox"
            checked={lineWeights}
            onChange={(e) => setLineWeights(e.target.checked)}
          />
          Lineweights
        </label>
        <label className="toggle" title="Draw lines with their linetypes (dashes, dots)">
          <input
            type="checkbox"
            checked={lineTypes}
            onChange={(e) => setLineTypes(e.target.checked)}
          />
          Linetypes
        </label>
        {doc && (
          <span className="muted">
            {doc.entities.length} editable entities
            {skipped.length > 0 &&
              ` · not editable: ${skipped.map(([t, n]) => `${n} ${t}`).join(", ")}`}
          </span>
        )}
      </header>
      {error && <p className="error">{error}</p>}
      {doc && (
        <Editor
          id={id}
          name={meta?.name ?? "drawing.dxf"}
          doc={doc}
          viewerRef={viewerRef}
          lineWeights={lineWeights}
          lineTypes={lineTypes}
        />
      )}
      {doc && doc.warnings.length > 0 && (
        <details className="warnings">
          <summary>{doc.warnings.length} warnings while reading the file</summary>
          <ul>
            {doc.warnings.map((w, i) => (
              <li key={i}>
                {w.line !== undefined && <span className="muted">line {w.line}: </span>}
                <bdi>{w.message}</bdi>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

interface EditorProps {
  id: string;
  name: string;
  doc: DxfDocumentJson;
  viewerRef: React.Ref<ViewerHandle>;
  lineWeights: boolean;
  lineTypes: boolean;
}

function Editor({ id, name, doc, viewerRef, lineWeights, lineTypes }: EditorProps) {
  const [viewer, setViewer] = useState<DxfViewer | null>(null);
  const [history, setHistory] = useState<History>(emptyHistory);
  const [message, setMessage] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<Vec2 | null>(null);
  const [saving, setSaving] = useState(false);
  const dragging = useRef(false);
  dragging.current = dragOffset !== null;

  const now = useMemo(() => edited(doc.entities, history.done), [doc, history]);
  const byHandle = useMemo(() => new Map(now.entities.map((e) => [e.handle, e])), [now]);
  const pickable = useMemo(() => visibleEntities(doc, now.entities), [doc, now]);
  const lineOf = useMemo(() => {
    const lines = new Map(doc.entities.map((e) => [e.handle, e.line]));
    return (handle: string) => lines.get(handle);
  }, [doc]);
  const layers = useMemo(() => doc.layers.map((l) => l.name), [doc]);
  const hoveredEntity = (hovered && byHandle.get(hovered)) || null;
  const selectedEntity = (selected && byHandle.get(selected)) || null;
  // Lineweight and linetype only mean something for the line-drawn types.
  const selectedStyle = useMemo(
    () =>
      selectedEntity && ["LINE", "CIRCLE", "ARC"].includes(selectedEntity.type)
        ? lineStyle(doc, selectedEntity)
        : null,
    [doc, selectedEntity],
  );

  const sync = useMemo(() => (viewer ? new SceneSync(viewer) : null), [viewer]);
  useEffect(() => () => sync?.dispose(), [sync]);
  useEffect(() => sync?.setEdited(now.changed, lineOf), [sync, now, lineOf]);
  useEffect(
    () => sync?.setHighlight("hover", hoveredEntity === selectedEntity ? null : hoveredEntity),
    [sync, hoveredEntity, selectedEntity],
  );
  useEffect(() => sync?.setHighlight("select", selectedEntity), [sync, selectedEntity]);

  // The latest history, also between a change and the next render, so that
  // commands are checked against it synchronously.
  const historyRef = useRef(history);
  const update = useCallback((next: History) => {
    historyRef.current = next;
    setHistory(next);
    setMessage(null);
  }, []);

  /** Adds a command; shows why when it cannot apply. Returns whether it applied. */
  const run = useCallback(
    (cmd: EditCommand): boolean => {
      try {
        update(push(historyRef.current, doc.entities, cmd));
        return true;
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        setMessage(e.message);
        return false;
      }
    },
    [doc, update],
  );
  const doUndo = useCallback(() => update(undo(historyRef.current)), [update]);
  const doRedo = useCallback(() => update(redo(historyRef.current)), [update]);
  const doSave = useCallback(async () => {
    setSaving(true);
    try {
      const file = await saveDrawing(id, historyRef.current.done);
      download(file.blob, file.name ?? name.replace(/(\.dxf)?$/i, "-edited.dxf"));
      setMessage(null);
    } catch (e) {
      setMessage(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }, [id, name]);
  const doDelete = useCallback(() => {
    if (selected && run({ kind: "delete", handle: selected })) setSelected(null);
  }, [selected, run]);

  useCanvasPointer(viewer, {
    pick: (p, tolerance) => pick(pickable, p, tolerance),
    hover: (e) => setHovered(e?.handle ?? null),
    click: (e) => setSelected(e?.handle ?? null),
    dragTarget: (p, tolerance) =>
      selectedEntity && distanceTo(selectedEntity, p) <= tolerance ? selectedEntity : null,
    drag: (e, d) => {
      sync?.dragTo(e, d);
      setDragOffset(d);
    },
    drop: (e, d) => {
      // Dragged back to where it started: nothing to record.
      const moved = d && (d.x !== 0 || d.y !== 0);
      if (moved && run({ kind: "move", handle: e.handle, dx: d.x, dy: d.y })) sync?.commitDrag();
      else sync?.cancelDrag();
      setDragOffset(null);
    },
  });

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const mod = ev.ctrlKey || ev.metaKey;
      const key = ev.key.toLowerCase();
      const t = ev.target;
      if (mod && key === "s") {
        ev.preventDefault();
        // Leaving a panel field applies what was typed in it, before saving.
        if (t instanceof HTMLElement) t.blur();
        void doSave();
        return;
      }
      // Fields keep their own keys (Delete, undo of typing, ...).
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      if (t instanceof HTMLSelectElement) return;
      // The history stays as it is while an entity is being dragged.
      if (dragging.current) return;
      if (ev.key === "Escape") setSelected(null);
      else if (ev.key === "Delete" || ev.key === "Backspace") doDelete();
      else if (mod && key === "z" && !ev.shiftKey) doUndo();
      else if (mod && ((key === "z" && ev.shiftKey) || key === "y")) doRedo();
      else return;
      ev.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doDelete, doUndo, doRedo, doSave]);

  return (
    <div className="workspace">
      <Viewer
        ref={viewerRef}
        url={fileUrl(id)}
        encoding={doc.encoding}
        lineWeights={lineWeights}
        lineTypes={lineTypes}
        onReady={setViewer}
      >
        {viewer && selectedEntity && (
          <SelectionMarks
            viewer={viewer}
            entity={selectedEntity}
            offset={dragOffset}
            color={cssColor(SELECT_COLOR)}
          />
        )}
      </Viewer>
      <PropertiesPanel
        entity={selectedEntity}
        lineStyle={selectedStyle}
        layers={layers}
        edits={history.done.length}
        canUndo={history.done.length > 0}
        canRedo={history.undone.length > 0}
        message={message}
        saving={saving}
        onSave={() => void doSave()}
        onUndo={doUndo}
        onRedo={doRedo}
        onDelete={doDelete}
        onSet={(prop, value) =>
          selected !== null && run({ kind: "setProp", handle: selected, prop, value })
        }
      />
    </div>
  );
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Revoked after the click has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
