import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // 两个语言入口都要能在 Pages 仓库子路径下直接刷新，无需服务端路由。
  base: "./",
  build: { rollupOptions: { input: ["index.html", "en/index.html"] } },
  plugins: [react(), tailwindcss()],
});
