import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // Both language URLs must reload under the Pages project path without a server router.
  base: "./",
  build: { rollupOptions: { input: ["index.html", "en/index.html"] } },
  plugins: [react(), tailwindcss()],
});
