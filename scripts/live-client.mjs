// Private Vite worker. Never listen on a TCP port or restart the app server.
import http from "node:http";
import path from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

if (!process.send) throw new Error("Start Developer Mode from Settings.");
process.on("disconnect", () => process.exit());
const server = http.createServer();
const root = process.cwd();
const vite = await createServer({
  configFile: false,
  envFile: false,
  root,
  publicDir: false,
  cacheDir: "node_modules/.vite-desktop",
  plugins: [react(), tailwind()],
  resolve: { alias: { "@shared": path.join(root, "src/shared") } },
  optimizeDeps: { entries: ["src/client/main.tsx"] },
  server: {
    middlewareMode: true,
    cors: false,
    hmr: { server, path: "/__desktop_hmr" },
    fs: { strict: true, allow: ["index.html", "src/client", "src/shared", "node_modules"] },
    // Poll only the UI tree. Native file events can be unavailable in a Mac host.
    watch: {
      usePolling: true,
      interval: 350,
      ignored(file) {
        const relative = path.relative(root, file);
        return !!relative && !/^(?:index\.html$|src$|src\/(?:client|shared)(?:\/|$))/.test(relative);
      },
    },
  },
});
server.on("request", (req, res) => {
  if (req.url === "/") req.url = "/index.html";
  vite.middlewares(req, res);
});
server.listen(process.argv[2], () => process.send("ready"));
