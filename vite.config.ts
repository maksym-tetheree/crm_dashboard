import path from "path";
import { fileURLToPath } from "url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import pkg from "./package.json";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
    },
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: path.resolve(root, "dist"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: `assets/widget-${pkg.version}.js`,
        chunkFileNames: `assets/chunk-${pkg.version}-[name].js`,
        assetFileNames: (info) => {
          if (info.name?.endsWith(".css")) return `assets/styles-${pkg.version}.css`;
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/crm-proxy": {
        target: "http://127.0.0.1:8787",
        rewrite: (requestPath) => requestPath.replace(/^\/crm-proxy/, ""),
      },
    },
  },
});
