import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the project site under /K3yCut/; everywhere else
  // (local dev, Vercel, a custom domain) the app is served from the root.
  // The deploy workflow sets GITHUB_PAGES=1 so only Pages builds get the
  // sub-path base — never hard-code /K3yCut/ here.
  base: process.env.GITHUB_PAGES === "1" ? "/K3yCut/" : "/",
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: "127.0.0.1",
  },
});
