import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./styles.css";

try {
  if (localStorage.getItem("mac50g-theme") === "light") {
    document.documentElement.dataset.theme = "light";
  }
} catch { /* 浏览器禁用本地存储时沿用默认深色。 */ }

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
