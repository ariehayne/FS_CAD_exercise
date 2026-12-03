// One drawing: toolbar, canvas and side panel. Hover and click pick entities
// on the canvas; the selected one is shown in the panel, where it can be
// edited. A selected entity can be dragged to move it. Toolbar tools add
// lines, circles, text and dimensions. Every edit is a command in the
// history, so it can be undone.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  applyCommands,
  dimensionLayout,
  dimensionText,
  dimStyleOf,
  distanceTo,
  entitiesInBox,
  entityIndex,
  isLaidOut,
  keyPoints,
  measuredText,
  nearestSnap,
  plainText,
  textCorners,
  EditError,
  lineStyle,
  pick,
  type DimensionEntity,
  type DxfDocumentJson,
  type DxfEntity,
  type EditCommand,
  type EditResult,
  type Snap,
  type Vec2,
} from "@cad/dxf-core";
import type { DxfViewer } from "dxf-viewer";
import {
  fileUrl,
  getDocument,
  getDrawing,
  getHistory,
  putHistory,
  saveDrawing,
  type DrawingMeta,
  type StoredHistory,
} from "./api";
import { HistorySync, settled, trackSync, type SyncStatus } from "./historySync";
import {
  allCommands,
  commandsOf,
  edited,
  emptyHistory,
  push,
  redo,
  undo,
  visibleEntities,
  type History,
  type Step,
} from "./edits";
import { FONT_NAME } from "./fonts";
import { fontReport, type FontUse } from "./fontReport";
import { PropertiesPanel, type DimensionInfo } from "./PropertiesPanel";
import { SceneSync, SELECT_COLOR } from "./sceneSync";
import { SelectionMarks, ToolMarks } from "./SelectionMarks";
import {
  click,
  newTextHeight,
  preview,
  prompt,
  startTool,
  takesPoints,
  type ToolKind,
  type ToolState,
} from "./tools";
import { useCanvasPointer, type DragAt, type SelectBox } from "./useCanvasPointer";
import { drawWith } from "./viewerEntity";
import { Viewer, type ViewerHandle } from "./Viewer";

const cssColor = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;

export function DrawingPage({ id, onClose }: { id: string; onClose: () => void }) {
  const [meta, setMeta] = useState<DrawingMeta | null>(null);
  const [doc, setDoc] = useState<DxfDocumentJson | null>(null);
  // The history the server kept; null when it could not be read (undefined: loading).
  const [stored, setStored] = useState<StoredHistory | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const viewerRef = useRef<ViewerHandle>(null);
  const [lineWeights, setLineWeights] = useState(true);
  const [lineTypes, setLineTypes] = useState(true);
  const [missingChars, setMissingChars] = useState<string[]>([]);
  const [toolKind, setToolKind] = useState<ToolKind | null>(null);
  const fonts = useMemo(() => (doc ? fontReport(doc) : []), [doc]);

  useEffect(() => {
    // A page that just closed may still be writing this drawing's history: read it after.
    const history = settled(id).then(() => getHistory(id).catch(() => null));
    Promise.all([getDrawing(id), getDocument(id), history])
      .then(([m, d, h]) => {
        setMeta(m);
        setStored(h);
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
        {TOOL_GROUPS.map(([group, tools]) => (
          <span key={group} className="tool-group" role="group" aria-label={`Add: ${group}`}>
            <span className="muted">{group}:</span>
            {tools.map(([kind, label, title]) => (
              <button
                key={kind}
                type="button"
                aria-pressed={toolKind === kind}
                title={title}
                disabled={!doc}
                onClick={() => setToolKind(toolKind === kind ? null : kind)}
              >
                {label}
              </button>
            ))}
          </span>
        ))}
        {doc && (
          <span className="muted">
            {doc.entities.length} editable entities
            {skipped.length > 0 &&
              ` · not editable: ${skipped.map(([t, n]) => `${n} ${t}`).join(", ")}`}
          </span>
        )}
      </header>
      {error && <p className="error">{error}</p>}
      {doc && stored !== undefined && (
        <Editor
          id={id}
          stored={stored}
          name={meta?.name ?? "drawing.dxf"}
          doc={doc}
          viewerRef={viewerRef}
          lineWeights={lineWeights}
          lineTypes={lineTypes}
          onMissingChars={setMissingChars}
          toolKind={toolKind}
          onToolKind={setToolKind}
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
      <FontsDetails fonts={fonts} missing={missingChars} />
    </div>
  );
}

/** The fonts the drawing names, all drawn with the bundled ones, and characters none has. */
function FontsDetails({ fonts, missing }: { fonts: FontUse[]; missing: string[] }) {
  const used = fonts.filter((f) => f.used);
  const unused = fonts.filter((f) => !f.used);
  if (used.length === 0 && missing.length === 0) return null;
  const parts = [];
  if (used.length > 0) {
    parts.push(
      `${used.length === 1 ? "1 font" : `${used.length} fonts`} of the drawing drawn with ${FONT_NAME}`,
    );
  }
  if (missing.length > 0) {
    parts.push(
      `${missing.length === 1 ? "1 character" : `${missing.length} characters`} in no font`,
    );
  }
  return (
    <details className="warnings">
      <summary>Fonts: {parts.join(" · ")}</summary>
      <p className="muted">
        The drawing&apos;s fonts are not available in the browser; its text is drawn with{" "}
        {FONT_NAME} (Latin, Greek, Cyrillic, Hebrew, Arabic), so widths can differ.
      </p>
      <ul>
        {used.map((f) => (
          <li key={f.font}>
            <bdi>{f.font}</bdi>
            {f.styles.length > 0 && <span className="muted"> · style {f.styles.join(", ")}</span>}
          </li>
        ))}
      </ul>
      {unused.length > 0 && (
        <p className="muted">
          In styles no text uses: <bdi>{unused.map((f) => f.font).join(", ")}</bdi>
        </p>
      )}
      {missing.length > 0 && (
        <p>
          In no font, drawn as a placeholder:{" "}
          <bdi className="missing-chars">{missing.join(" ")}</bdi>
        </p>
      )}
    </details>
  );
}

interface EditorProps {
  id: string;
  /** The history the server kept, to continue from; null when it could not be read. */
  stored: StoredHistory | null;
  name: string;
  doc: DxfDocumentJson;
  viewerRef: React.Ref<ViewerHandle>;
  lineWeights: boolean;
  lineTypes: boolean;
  /** Characters of the drawing's texts which no font has, once it is drawn. */
  onMissingChars(chars: string[]): void;
  /** The tool chosen in the toolbar, if any. */
  toolKind: ToolKind | null;
  onToolKind(kind: ToolKind | null): void;
}

function Editor({
  id,
  stored,
  name,
  doc,
  viewerRef,
  lineWeights,
  lineTypes,
  onMissingChars,
  toolKind,
  onToolKind,
}: EditorProps) {
  const [viewer, setViewer] = useState<DxfViewer | null>(null);
  // Where the editor starts: the kept history, or nothing when it cannot be used,
  // and then the kept one is left as it is on the server (not overwritten).
  const [start] = useState((): { history: History; problem: string | null } => {
    if (!stored) {
      return {
        history: emptyHistory,
        problem: "The edits kept on the server could not be read; edits made here are not kept.",
      };
    }
    // Checked on the server when written, but the drawing's reading may have changed since.
    try {
      applyCommands(doc.entities, allCommands(stored), doc);
      return { history: { done: stored.done, undone: stored.undone }, problem: null };
    } catch {
      return {
        history: emptyHistory,
        problem:
          "The edits kept on the server no longer apply to this drawing, so it opened without " +
          "them; edits made here are not kept, so as not to replace them.",
      };
    }
  });
  const [history, setHistory] = useState<History>(start.history);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(
    start.problem ? { kind: "conflict", message: start.problem } : { kind: "kept" },
  );
  const syncRef = useRef<HistorySync | null>(null);
  useEffect(() => {
    if (!stored || start.problem) return;
    const sync = new HistorySync(stored.revision, (body) => putHistory(id, body), setSyncStatus);
    syncRef.current = sync;
    trackSync(id, sync);
    // Leaving with edits not yet on the server: ask first.
    const onLeave = (ev: BeforeUnloadEvent) => {
      if (sync.busy()) ev.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
      // What is queued is still sent; the next page of this drawing waits for it.
      sync.close();
      syncRef.current = null;
    };
  }, [id, stored, start]);
  // Each change to the history is sent; the one it started with is already there.
  const startHistory = useRef(history);
  useEffect(() => {
    if (history !== startHistory.current) syncRef.current?.push(history);
  }, [history]);
  const [message, setMessage] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  // A selection of several entities (selected is null then).
  const [many, setMany] = useState<readonly string[]>([]);
  /** Selects these handles: one goes to `selected`, several to `many`. */
  const select = useCallback((handles: readonly string[]) => {
    setSelected(handles.length === 1 ? handles[0]! : null);
    setMany(handles.length > 1 ? handles : []);
  }, []);
  const selectOnly = useCallback((h: string | null) => select(h ? [h] : []), [select]);
  const [selectBox, setSelectBox] = useState<SelectBox | null>(null);
  // A drag in progress: the command it would make, shown before it is made.
  // `offset` is set when the dragged entity is shifted rather than redrawn.
  const [drag, setDrag] = useState<{
    handle: string;
    cmd: EditCommand;
    offset: Vec2 | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  // The tool: its state, and the cursor (snapped) while it is on.
  const [tool, setTool] = useState<ToolState | null>(null);
  const [cursor, setCursor] = useState<{ at: Vec2; snap: Snap | null } | null>(null);
  useEffect(() => {
    setTool(toolKind ? startTool(toolKind) : null);
    setCursor(null);
    if (toolKind) selectOnly(null);
  }, [toolKind]);
  const dragging = useRef(false);
  dragging.current = drag !== null;

  const now = useMemo(() => edited(doc.entities, history.done, doc), [doc, history]);
  // What is drawn: the edits and, during a drag, what it would change, so the
  // dimensions on a dragged entity follow it live.
  const shown = useMemo(() => {
    if (!drag) return now.changed;
    let preview: EditResult;
    try {
      preview = applyCommands(doc.entities, [...commandsOf(history.done), drag.cmd], doc);
    } catch {
      return now.changed;
    }
    if (drag.offset) {
      // The dragged entity itself is shifted on screen, not drawn again.
      const before = now.changed.get(drag.handle);
      if (before !== undefined) preview.set(drag.handle, before);
      else preview.delete(drag.handle);
    }
    return preview;
  }, [doc, history, now, drag]);
  const byHandle = useMemo(() => new Map(now.entities.map((e) => [e.handle, e])), [now]);
  const pickable = useMemo(() => visibleEntities(doc, now.entities), [doc, now]);
  // Picking and snapping look only at the entities near the cursor.
  const index = useMemo(() => entityIndex(pickable), [pickable]);
  const near = (p: Vec2, radius: number) => index.near(p, radius);
  const lineOf = useMemo(() => {
    const lines = new Map(doc.entities.map((e) => [e.handle, e.line]));
    return (handle: string) => lines.get(handle);
  }, [doc]);
  const layers = useMemo(() => doc.layers.map((l) => l.name), [doc]);
  const hoveredEntity = (hovered && byHandle.get(hovered)) || null;
  const selectedEntity = (selected && byHandle.get(selected)) || null;
  // Those still there: an undo may have taken some away.
  const manyEntities = useMemo(
    () => many.map((h) => byHandle.get(h)).filter((e): e is DxfEntity => e !== undefined),
    [many, byHandle],
  );
  // Gone ones leave the selection for good (a redo does not bring them back into it),
  // and one left over is an ordinary selection.
  useEffect(() => {
    if (manyEntities.length !== many.length) select(manyEntities.map((e) => e.handle));
  }, [many, manyEntities, select]);
  // A dimension whose text is being dragged is shown as it would be.
  const selectedShown =
    (drag && !drag.offset && drag.handle === selected && shown.get(drag.handle)) || selectedEntity;
  // Lineweight and linetype only mean something for the line-drawn types.
  const selectedStyle = useMemo(
    () =>
      selectedEntity && ["LINE", "CIRCLE", "ARC"].includes(selectedEntity.type)
        ? lineStyle(doc, selectedEntity)
        : null,
    [doc, selectedEntity],
  );

  const selectedDimension = useMemo(
    () => (selectedEntity?.type === "DIMENSION" ? dimensionInfo(doc, selectedEntity) : null),
    [doc, selectedEntity],
  );

  useEffect(() => onMissingChars(viewer?.GetMissingChars() ?? []), [viewer, onMissingChars]);

  const sync = useMemo(
    () => (viewer ? new SceneSync(viewer, drawWith(viewer, doc)) : null),
    [viewer, doc],
  );
  useEffect(() => () => sync?.dispose(), [sync]);
  useEffect(() => sync?.setEdited(shown, lineOf), [sync, shown, lineOf]);
  useEffect(
    () => sync?.setHighlight("hover", hoveredEntity === selectedEntity ? null : hoveredEntity),
    [sync, hoveredEntity, selectedEntity],
  );
  useEffect(() => sync?.setHighlight("select", selectedShown), [sync, selectedShown]);
  useEffect(() => sync?.setSelection(manyEntities), [sync, manyEntities]);
  // New text matches the drawing's.
  const textHeight = useMemo(() => newTextHeight(doc.entities, doc.textSize), [doc]);
  const previewAdded = useMemo(() => {
    const added = tool && cursor ? preview(tool, cursor.at, textHeight) : null;
    if (!added) return null;
    try {
      return applyCommands([], [{ ...added, handle: "preview" }], doc).get("preview")!;
    } catch {
      return null;
    }
  }, [doc, tool, cursor, textHeight]);
  useEffect(() => sync?.setPreview(previewAdded), [sync, previewAdded]);
  // A text just added: the panel puts the cursor in its text field.
  const [typeText, setTypeText] = useState<string | null>(null);
  // Only right after it is added: not when it is selected again, or comes back with a redo.
  const textFocused = useCallback(() => setTypeText(null), []);

  // Text is picked and outlined by the box the viewer drew it in: the file's
  // own, or for an edited entity its overlay's, once built.
  const [editsDrawn, editDrawn] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!sync) return;
    sync.onEditDrawn = editDrawn;
    return () => {
      sync.onEditDrawn = null;
    };
  }, [sync]);
  const textOutline = useCallback(
    (e: DxfEntity) => {
      if (e.type === "DIMENSION") {
        const text = dimensionLayout(e, dimStyleOf(doc, e))?.text;
        return text ? textCorners(text) : null;
      }
      if (!viewer || (e.type !== "TEXT" && e.type !== "MTEXT")) return null;
      if (!now.changed.has(e.handle)) return viewer.GetTextBox(e.line);
      return sync?.editedTextBox(e.handle, e.line) ?? null;
    },
    // editsDrawn: a new function when an overlay is drawn, so the marks read its box.
    [viewer, sync, doc, now, editsDrawn],
  );

  // The latest history, also between a change and the next render, so that
  // commands are checked against it synchronously.
  const historyRef = useRef(history);
  const update = useCallback((next: History) => {
    historyRef.current = next;
    setHistory(next);
    setMessage(null);
  }, []);

  /** Adds a step; shows why when it cannot apply. Returns whether it applied. */
  const run = useCallback(
    (cmd: Step): boolean => {
      try {
        update(push(historyRef.current, doc.entities, cmd, doc));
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
      const file = await saveDrawing(id, commandsOf(historyRef.current.done));
      download(file.blob, file.name ?? name.replace(/(\.dxf)?$/i, "-edited.dxf"));
      setMessage(null);
    } catch (e) {
      setMessage(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }, [id, name]);
  const doDelete = useCallback(() => {
    if (manyEntities.length > 1) {
      // One step, so one undo brings them all back.
      if (run(manyEntities.map((e) => ({ kind: "delete", handle: e.handle })))) select([]);
    } else if (selected && run({ kind: "delete", handle: selected })) selectOnly(null);
  }, [selected, manyEntities, run, select, selectOnly]);

  // While an entity is dragged: the point it snaps to, if any.
  const [dragSnap, setDragSnap] = useState<Snap | null>(null);
  /**
   * The move of a drag, snapped: when it was pressed near one of the
   * entity's own snap points, that point goes onto a snap point of another
   * entity near the cursor.
   */
  const snapMove = (e: DxfEntity, at: DragAt): { d: Vec2; snap: Snap | null } => {
    const raw = { x: at.to.x - at.from.x, y: at.to.y - at.from.y };
    const base = nearestSnap([e], at.from, 2 * at.tolerance);
    if (!base) return { d: raw, snap: null };
    const moved = { x: base.point.x + raw.x, y: base.point.y + raw.y };
    const others = near(moved, 2 * at.tolerance).filter((x) => x.handle !== e.handle);
    const snap = nearestSnap(others, moved, 2 * at.tolerance);
    if (!snap) return { d: raw, snap: null };
    return { d: { x: snap.point.x - base.point.x, y: snap.point.y - base.point.y }, snap };
  };

  /** A handle for an entity being added: one no entity has. */
  const newHandle = () => {
    let n = 1;
    // Not one an entity has or had: a deleted added one keeps its handle in the edits.
    const taken = (h: string) => byHandle.has(h) || now.changed.has(h) || lineOf(h) !== undefined;
    while (taken(`new${n}`)) n++;
    return `new${n}`;
  };

  useCanvasPointer(viewer, {
    tool: tool && {
      move: (p, tolerance) => {
        // Points snap; a circle is found by picking.
        const snap = takesPoints(tool)
          ? nearestSnap(near(p, 2 * tolerance), p, 2 * tolerance)
          : null;
        setCursor({ at: snap?.point ?? p, snap });
        setHovered(
          !takesPoints(tool) && !tool.circle
            ? (pickCircle(near(p, tolerance), p, tolerance)?.handle ?? null)
            : null,
        );
      },
      click: (p, tolerance) => {
        const snap = takesPoints(tool)
          ? nearestSnap(near(p, 2 * tolerance), p, 2 * tolerance)
          : null;
        const next = click(
          tool,
          snap?.point ?? p,
          pickCircle(near(p, tolerance), p, tolerance),
          textHeight,
        );
        setTool(next.state);
        setHovered(null);
        if (next.add) {
          const handle = newHandle();
          if (run({ ...next.add, handle })) {
            onToolKind(null);
            selectOnly(handle);
            if (next.add.kind === "addEntity" && next.add.entity.type === "TEXT")
              setTypeText(handle);
          }
        }
      },
    },
    pick: (p, tolerance) => pick(near(p, tolerance), p, tolerance, textOutline),
    hover: (e) => setHovered(e?.handle ?? null),
    click: (e, toggle) => {
      // Shift and a click on nothing leaves the selection as it is.
      if (toggle && !e) return;
      if (!toggle || !e) return selectOnly(e?.handle ?? null);
      const current = many.length > 0 ? many : selected ? [selected] : [];
      select(
        current.includes(e.handle) ? current.filter((h) => h !== e.handle) : [...current, e.handle],
      );
    },
    boxing: setSelectBox,
    box: (a, b, crossing) =>
      select(entitiesInBox(pickable, a, b, crossing, textOutline).map((e) => e.handle)),
    dragTarget: (p, tolerance) =>
      selectedEntity &&
      // A dimension's drag moves its text, for those this tool can lay out again.
      (selectedEntity.type !== "DIMENSION" || dimensionInfo(doc, selectedEntity).editable) &&
      // On the entity, or on one of its grips (a circle's center).
      (distanceTo(selectedEntity, p, textOutline) <= tolerance ||
        keyPoints(selectedEntity).some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= tolerance))
        ? selectedEntity
        : null,
    drag: (e, raw, at) => {
      if (e.type === "DIMENSION") {
        const cmd = moveTextBy(doc, e, raw);
        if (cmd) setDrag({ handle: e.handle, cmd, offset: null });
        return;
      }
      const { d, snap } = snapMove(e, at);
      setDragSnap(snap);
      sync?.dragTo(e, d);
      setDrag({
        handle: e.handle,
        cmd: { kind: "move", handle: e.handle, dx: d.x, dy: d.y },
        offset: d,
      });
    },
    drop: (e, raw, at) => {
      setDragSnap(null);
      const d = raw && e.type !== "DIMENSION" ? snapMove(e, at).d : raw;
      // Dragged back to where it started: nothing to record.
      const moved = d && (d.x !== 0 || d.y !== 0);
      if (e.type === "DIMENSION") {
        const cmd = moved ? moveTextBy(doc, e, d) : null;
        if (cmd) run(cmd);
      } else if (moved && run({ kind: "move", handle: e.handle, dx: d.x, dy: d.y })) {
        sync?.commitDrag();
      } else {
        sync?.cancelDrag();
      }
      setDrag(null);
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
      if (ev.key === "Escape") {
        if (toolKind) onToolKind(null);
        else selectOnly(null);
      } else if (ev.key === "Delete" || ev.key === "Backspace") doDelete();
      else if (mod && key === "z" && !ev.shiftKey) doUndo();
      else if (mod && ((key === "z" && ev.shiftKey) || key === "y")) doRedo();
      else return;
      ev.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doDelete, doUndo, doRedo, doSave, toolKind, onToolKind]);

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
        {viewer && tool && (
          <>
            <ToolMarks
              viewer={viewer}
              points={takesPoints(tool) ? tool.points : []}
              snap={cursor?.snap ?? null}
              color={cssColor(SELECT_COLOR)}
            />
            <p className="tool-prompt">{prompt(tool)} · Esc to stop</p>
          </>
        )}
        {selectBox && (
          <div
            className={selectBox.crossing ? "select-box crossing" : "select-box"}
            style={{
              left: selectBox.x,
              top: selectBox.y,
              width: selectBox.width,
              height: selectBox.height,
            }}
          />
        )}
        {viewer && dragSnap && (
          <ToolMarks viewer={viewer} points={[]} snap={dragSnap} color={cssColor(SELECT_COLOR)} />
        )}
        {viewer && selectedShown && (
          <SelectionMarks
            viewer={viewer}
            entity={selectedShown}
            offset={drag?.offset ?? null}
            color={cssColor(SELECT_COLOR)}
            textOutline={textOutline}
          />
        )}
      </Viewer>
      <PropertiesPanel
        entity={selectedEntity}
        many={manyEntities}
        dimension={selectedDimension}
        lineStyle={selectedStyle}
        layers={layers}
        edits={history.done.length}
        canUndo={history.done.length > 0}
        canRedo={history.undone.length > 0}
        message={message}
        syncNote={syncNote(syncStatus, history.done.length)}
        saving={saving}
        onSave={() => void doSave()}
        onUndo={doUndo}
        onRedo={doRedo}
        onDelete={doDelete}
        typeText={typeText}
        onTextFocused={textFocused}
        onSet={(prop, value) =>
          manyEntities.length > 1
            ? run(manyEntities.map((e) => ({ kind: "setProp", handle: e.handle, prop, value })))
            : selected !== null && run({ kind: "setProp", handle: selected, prop, value })
        }
      />
    </div>
  );
}

/** What the panel says about the edits being kept on the server. */
function syncNote(s: SyncStatus, edits: number): { text: string; error: boolean } | null {
  switch (s.kind) {
    case "kept":
      return edits > 0
        ? { text: "Edits kept on the server; a reload keeps them.", error: false }
        : null;
    case "sending":
      return { text: "Keeping edits on the server…", error: false };
    case "failed":
      return { text: `Edits not kept on the server: ${s.message}`, error: true };
    case "conflict":
      return { text: s.message, error: true };
  }
}

const TOOL_GROUPS: [string, [ToolKind, string, string][]][] = [
  [
    "Draw",
    [
      ["line", "Line", "Add a line: its start, then its end"],
      ["circle", "Circle", "Add a circle: its center, then a point on it"],
      ["text", "Text", "Add text: where it starts, then type it in the panel"],
    ],
  ],
  [
    "Dimension",
    [
      ["linear", "Linear", "Add a horizontal or vertical dimension: two points, then its line"],
      ["aligned", "Aligned", "Add a dimension along two points: two points, then its line"],
      ["radius", "Radius", "Add a radius dimension: a circle or arc, then its side"],
      ["diameter", "Diameter", "Add a diameter dimension: a circle or arc, then its side"],
    ],
  ],
];

/** The circle or arc under p, for the radius and diameter tools. */
function pickCircle(entities: readonly DxfEntity[], p: Vec2, tolerance: number) {
  return pick(
    entities.filter((e) => e.type === "CIRCLE" || e.type === "ARC"),
    p,
    tolerance,
  );
}

const DIMENSION_KINDS = [
  "Linear",
  "Aligned",
  "Angular",
  "Diameter",
  "Radius",
  "Angular (3 points)",
  "Ordinate",
];

/** The command moving a dimension's text by d from where it is drawn now. */
function moveTextBy(doc: DxfDocumentJson, e: DimensionEntity, d: Vec2): EditCommand | null {
  const from = dimensionLayout(e, dimStyleOf(doc, e))?.text?.at;
  return from
    ? { kind: "moveDimText", handle: e.handle, to: { x: from.x + d.x, y: from.y + d.y } }
    : null;
}

function dimensionInfo(doc: DxfDocumentJson, d: DimensionEntity): DimensionInfo {
  const style = dimStyleOf(doc, d);
  const measured = measuredText(d, style);
  return {
    kind: DIMENSION_KINDS[d.dimType] ?? `Type ${d.dimType}`,
    style: d.style,
    measured: measured === null ? null : plainText(measured),
    shown: plainText(dimensionText(d, style)),
    editable: isLaidOut(d) && !d.extrusion,
  };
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
