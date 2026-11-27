import { defineConfig } from "vite";

// Served from https://quietstack-labs.github.io/redactfirst/
export default defineConfig({
  base: process.env.VITE_BASE ?? "/redactfirst/",
  build: { outDir: "dist", sourcemap: true },
});
