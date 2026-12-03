// Side panel: the edit history (undo/redo), what is selected, and its
// properties. Each property field keeps a draft while typing and applies it on
// Enter or when it loses focus; Escape puts the value back.

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { EDITABLE, type DxfEntity, type LineStyle, type Vec2 } from "@cad/dxf-core";

const LABELS: Record<string, string> = {
  layer: "Layer",
  start: "Start",
  end: "End",
  center: "Center",
  radius: "Radius",
  startAngle: "Start angle (°)",
  endAngle: "End angle (°)",
  insert: "Insert point",
  text: "Text",
  height: "Height",
};

export type PropValue = number | string | Vec2;

/** What the panel shows about a selected dimension. */
export interface DimensionInfo {
  /** "Linear", "Radius", ... */
  kind: string;
  style: string;
  /** The measured value as the dimension's style writes it, e.g. "R12.5". */
  measured: string | null;
  /** The text shown: the override with the value in it. */
  shown: string;
  /** Whether its text and geometry can be edited (linear, aligned, radius, diameter). */
  editable: boolean;
}

interface Props {
  entity: DxfEntity | null;
  /** A selection of several entities (box or Shift+click); entity is null then. */
  many: readonly DxfEntity[];
  dimension: DimensionInfo | null;
  /** The selected entity's resolved lineweight and linetype. */
  lineStyle: LineStyle | null;
  layers: string[];
  edits: number;
  canUndo: boolean;
  canRedo: boolean;
  message: string | null;
  /** Whether the edits are kept on the server. */
  syncNote: { text: string; error: boolean } | null;
  saving: boolean;
  onSave(): void;
  onUndo(): void;
  onRedo(): void;
  onDelete(): void;
  /** Applies a property change; returns false when it was rejected. */
  onSet(prop: string, value: PropValue): boolean;
  /** A text just added: its text field gets the focus, its placeholder selected to type over. */
  typeText?: string | null;
  /** Called once that field has the focus, so it takes it only once (not again on redo). */
  onTextFocused?(): void;
}

const num = (n: number) => String(Number(n.toFixed(6)));

export function PropertiesPanel(props: Props) {
  const { entity, edits, canUndo, canRedo, message } = props;
  return (
    <aside className="panel">
      <div className="panel-actions">
        <button type="button" onClick={props.onUndo} disabled={!canUndo} title="Ctrl+Z">
          Undo
        </button>
        <button type="button" onClick={props.onRedo} disabled={!canRedo} title="Ctrl+Shift+Z">
          Redo
        </button>
        <span className="muted">{edits === 1 ? "1 edit" : `${edits} edits`}</span>
        <button
          type="button"
          className="save"
          onClick={props.onSave}
          disabled={props.saving}
          title="Download the drawing with the edits applied (Ctrl+S)"
        >
          {props.saving ? "Saving…" : "Save DXF"}
        </button>
      </div>
      {message && <p className="error">{message}</p>}
      {props.syncNote && (
        <p className={props.syncNote.error ? "error" : "muted sync-note"}>{props.syncNote.text}</p>
      )}
      {entity ? (
        <EntityProps key={entity.handle} {...props} entity={entity} />
      ) : props.many.length > 1 ? (
        <ManyProps {...props} />
      ) : (
        <p className="muted">
          Click an entity to select it. Drag a selected entity to move it; Delete removes it. Shift
          and drag to select with a box: left to right takes what is wholly inside, right to left
          also what it touches. Shift and click adds or removes one.
        </p>
      )}
    </aside>
  );
}

/** Several selected entities: how many of each type, their layer, Delete. */
function ManyProps({ many, layers, onSet, onDelete }: Props) {
  const counts = new Map<string, number>();
  for (const e of many) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  const layersOf = new Set(many.map((e) => e.layer));
  const one = layersOf.size === 1 ? [...layersOf][0]! : "";
  return (
    <>
      <div className="panel-title">
        <h2>{many.length} selected</h2>
        <button type="button" onClick={onDelete} title="Delete them all (one undo step)">
          Delete
        </button>
      </div>
      <dl>
        <dt>Types</dt>
        <dd>
          {[...counts]
            .sort((a, b) => b[1] - a[1])
            .map(([type, n]) => `${n} ${type}`)
            .join(", ")}
        </dd>
        <dt>Layer</dt>
        <dd>
          <select value={one} onChange={(e) => onSet("layer", e.target.value)}>
            {one === "" && (
              <option value="" disabled>
                (several)
              </option>
            )}
            {(one === "" || layers.includes(one) ? layers : [one, ...layers]).map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </dd>
      </dl>
    </>
  );
}

const FROM = { entity: "", layer: " (ByLayer)", default: " (default)" } as const;

function EntityProps({
  entity,
  dimension,
  lineStyle,
  layers,
  onSet,
  onDelete,
  typeText,
  onTextFocused,
}: Props & { entity: DxfEntity }) {
  const kinds = EDITABLE[entity.type] ?? {};
  const record = entity as unknown as Record<string, PropValue>;
  return (
    <>
      <div className="panel-title">
        <h2>{entity.type}</h2>
        <button type="button" onClick={onDelete} title="Delete">
          Delete
        </button>
      </div>
      <dl>
        <dt>Handle</dt>
        <dd>{entity.handle}</dd>
        {dimension && (
          <>
            <dt>Kind</dt>
            <dd>{dimension.kind}</dd>
            <dt>Style</dt>
            <dd>
              <bdi>{dimension.style}</bdi>
            </dd>
            <dt>Measured</dt>
            <dd>
              <bdi>{dimension.measured ?? "—"}</bdi>
            </dd>
            <dt>Shown</dt>
            <dd>
              <bdi>{dimension.shown === "" ? "(no text)" : dimension.shown}</bdi>
            </dd>
          </>
        )}
        {lineStyle && (
          <>
            <dt>Lineweight</dt>
            <dd>
              {(lineStyle.lineweight / 100).toFixed(2)} mm{FROM[lineStyle.lineweightFrom]}
            </dd>
            <dt>Linetype</dt>
            <dd>
              <bdi>{lineStyle.linetype}</bdi>
              {FROM[lineStyle.linetypeFrom]}
            </dd>
          </>
        )}
        {Object.entries(kinds)
          // A dimension this tool cannot lay out again keeps its text.
          .filter(([prop]) => !dimension || dimension.editable || prop === "layer")
          .map(([prop, kind]) => (
            <div key={prop}>
              <dt>{dimension && prop === "text" ? "Text override" : (LABELS[prop] ?? prop)}</dt>
              <dd>
                {kind === "name" ? (
                  <select value={entity.layer} onChange={(e) => onSet(prop, e.target.value)}>
                    {(layers.includes(entity.layer) ? layers : [entity.layer, ...layers]).map(
                      (l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ),
                    )}
                  </select>
                ) : kind === "vec2" ? (
                  <PointField value={record[prop] as Vec2} onSet={(v) => onSet(prop, v)} />
                ) : kind === "text" || kind === "mtext" ? (
                  <Field
                    value={String(record[prop] ?? "")}
                    onSet={(v) => onSet(prop, v)}
                    dir="auto"
                    focus={typeText === entity.handle && prop === "text"}
                    onFocused={onTextFocused}
                  />
                ) : (
                  <NumberField value={record[prop] as number} onSet={(v) => onSet(prop, v)} />
                )}
              </dd>
            </div>
          ))}
      </dl>
      {dimension &&
        (dimension.editable ? (
          <p className="muted">
            Text: &lt;&gt; stands for the measured value; a single space hides the text. Drag the
            dimension to move its text.
          </p>
        ) : (
          <p className="muted">
            {dimension.kind} dimensions can be deleted or moved to another layer.
          </p>
        ))}
    </>
  );
}

/** A text input that applies its draft on Enter or blur; `onSet` false keeps the draft for fixing. */
function Field({
  value,
  onSet,
  dir,
  label,
  focus = false,
  onFocused,
}: {
  value: string;
  onSet: (v: string) => boolean;
  dir?: "auto";
  label?: string;
  /** Takes the focus with its value selected, when it appears. */
  focus?: boolean;
  onFocused?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus) return;
    input.current?.focus();
    input.current?.select();
    onFocused?.();
  }, [focus, onFocused]);
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  const [bad, setBad] = useState(false);
  // Set by Escape: the blur that follows must not apply the draft.
  const cancelled = useRef(false);
  // A new value from outside (undo, drag) replaces the draft.
  if (value !== shown) {
    setShown(value);
    setDraft(value);
    setBad(false);
  }
  const apply = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    setBad(draft !== value && !onSet(draft));
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") apply();
    if (e.key === "Escape") {
      cancelled.current = true;
      setDraft(value);
      setBad(false);
      e.currentTarget.blur();
    }
  };
  return (
    <input
      ref={input}
      value={draft}
      dir={dir}
      aria-label={label}
      aria-invalid={bad}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={apply}
      onKeyDown={onKey}
    />
  );
}

function parseNumber(s: string): number | null {
  const n = Number(s.trim());
  return s.trim() !== "" && Number.isFinite(n) ? n : null;
}

function NumberField({ value, onSet }: { value: number; onSet: (v: number) => boolean }) {
  return (
    <Field
      value={num(value)}
      onSet={(s) => {
        const n = parseNumber(s);
        return n !== null && onSet(n);
      }}
    />
  );
}

function PointField({ value, onSet }: { value: Vec2; onSet: (v: Vec2) => boolean }) {
  const set = (axis: "x" | "y") => (s: string) => {
    const n = parseNumber(s);
    return n !== null && onSet({ ...value, [axis]: n });
  };
  return (
    <span className="point">
      <Field value={num(value.x)} onSet={set("x")} label="x" />
      <Field value={num(value.y)} onSet={set("y")} label="y" />
    </span>
  );
}
