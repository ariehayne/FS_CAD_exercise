// Two screens: upload (with earlier uploads) and the drawing. The open
// drawing's id is in the URL hash (#/d/<id>), so a reload keeps it open.

import { useCallback, useEffect, useState, type DragEvent } from "react";
import { listDrawings, uploadDrawing, type DrawingMeta } from "./api";
import { DrawingPage } from "./DrawingPage";

const idFromHash = () => /^#\/d\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1] ?? null;

export function App() {
  const [id, setId] = useState(idFromHash);
  useEffect(() => {
    const onHash = () => setId(idFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const open = (next: string | null) => {
    window.location.hash = next ? `#/d/${next}` : "";
  };
  return id ? <DrawingPage key={id} id={id} onClose={() => open(null)} /> : <Home onOpen={open} />;
}

function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [drawings, setDrawings] = useState<DrawingMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    listDrawings()
      .then(setDrawings)
      .catch((e: Error) => setError(`Server: ${e.message}`));
  }, []);

  const upload = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      setBusy(true);
      setError(null);
      try {
        onOpen((await uploadDrawing(file)).id);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [onOpen],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void upload(e.dataTransfer.files[0]);
  };

  return (
    <main className="home">
      <h1>Mini CAD Viewer</h1>
      <label
        className={`dropzone${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input
          type="file"
          accept=".dxf"
          disabled={busy}
          onChange={(e) => void upload(e.target.files?.[0])}
        />
        {busy ? "Uploading…" : "Drop a DXF file here, or click to choose one"}
      </label>
      {error && <p className="error">{error}</p>}
      {drawings.length > 0 && (
        <section>
          <h2>Uploaded drawings</h2>
          <ul className="drawings">
            {drawings.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => onOpen(d.id)}>
                  <bdi>{d.name}</bdi>
                </button>
                <span className="muted">
                  {formatSize(d.size)} · {new Date(d.uploadedAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
