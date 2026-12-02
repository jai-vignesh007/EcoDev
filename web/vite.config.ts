import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Relative asset paths: the same build works at / (local) and at
  // /EcoDev/ (GitHub Pages project site).
  base: "./",
  server: { port: 5173 },
});
