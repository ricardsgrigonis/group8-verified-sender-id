import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The browser always calls same-origin /api/*. In development Vite forwards
// those calls to the NestJS API; in Docker, server.mjs does the same.
// The default is a running sandbox on port 80; with another SANDBOX_HTTP_PORT
// set API_UPSTREAM_URL, for example http://localhost:8080/api.
const upstream = process.env.API_UPSTREAM_URL ?? "http://localhost/api";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: upstream,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
