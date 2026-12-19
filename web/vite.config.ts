import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// GitHub Pages serves the app under /orbit-receipt/. Override with VITE_BASE_PATH for other hosts.
export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/orbit-receipt/",
  plugins: [react()],
  server: { port: 5173, strictPort: false },
  build: { outDir: "dist", sourcemap: false },
});
