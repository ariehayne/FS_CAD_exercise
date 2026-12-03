import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";

// API_PORT, not PORT: `npm run dev` starts this and Vite together, and PORT is often meant for Vite.
const port = Number(process.env.API_PORT ?? 3001);
// Local only by default; Docker sets HOST=0.0.0.0.
const host = process.env.HOST ?? "127.0.0.1";
// Default: apps/server/data (git-ignored).
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url));
// The built web app to serve as well (Docker sets it); in development Vite serves it.
const webDir = process.env.WEB_DIR || undefined;
const app = buildApp({ dataDir, logger: true, webDir });
app.listen({ port, host }).then(() => {
  console.log(
    `server listening on http://${host}:${port} (drawings in ${dataDir}` +
      (webDir ? `, web app from ${webDir})` : ")"),
  );
});

// Stop cleanly (finishing requests in flight), also as PID 1 in Docker, where
// Node would otherwise ignore SIGTERM until the container is killed.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
