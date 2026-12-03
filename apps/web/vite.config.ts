import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The browser talks to the backend through /api, so there is no CORS setup.
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.API_PORT ?? 3001}`,
        rewrite: (p) => p.replace(/^\/api/, ""),
      },
    },
  },
});
