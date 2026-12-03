import { useEffect, useState } from "react";

export function App() {
  const [server, setServer] = useState("checking…");
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d: { ok: boolean }) => setServer(d.ok ? "up" : "down"))
      .catch(() => setServer("down"));
  }, []);
  return (
    <main>
      <h1>Mini CAD Viewer</h1>
      <p>Server: {server}</p>
    </main>
  );
}
