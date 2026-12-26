import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // Keep /en/ as a static alias so old bookmarks still load under the Pages project path.
  base: "./",
  build: { rollupOptions: { input: ["index.html", "en/index.html", "zh/index.html"] } },
  plugins: [react(), tailwindcss()],
});
