import { readFileSync, readdirSync, writeFileSync } from "node:fs";

// 自托管字体和脚本随页面分发，保留其原始许可。Tailwind 生成的样式也会进入发布目录。
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
const sections = [];
for (const [dir, pkg] of Object.entries(packages)) {
  if (!dir || (pkg.dev && dir !== "node_modules/tailwindcss")) continue;
  const files = readdirSync(dir).filter(name => /^(license|licence|copyright|notice)/i.test(name));
  if (!files.length) throw new Error("缺少许可文件 " + dir);
  const texts = files.map(file => readFileSync(dir + "/" + file, "utf8").trim());
  sections.push([dir.slice("node_modules/".length) + " " + pkg.version, ...texts].join("\n\n"));
}
writeFileSync("dist/THIRD-PARTY.txt", sections.join("\n\n----------\n\n") + "\n");
