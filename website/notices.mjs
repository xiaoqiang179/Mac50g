import { readFileSync, readdirSync, writeFileSync } from "node:fs";

// Keep notices for the bundled fonts, scripts, and generated Tailwind styles.
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
const sections = [];
for (const [dir, pkg] of Object.entries(packages)) {
  if (!dir || (pkg.dev && dir !== "node_modules/tailwindcss")) continue;
  const files = readdirSync(dir).filter(name => /^(license|licence|copyright|notice)/i.test(name));
  if (!files.length) throw new Error("Missing license file in " + dir);
  const texts = files.map(file => readFileSync(dir + "/" + file, "utf8").trim());
  sections.push([dir.slice("node_modules/".length) + " " + pkg.version, ...texts].join("\n\n"));
}
writeFileSync("dist/THIRD-PARTY.txt", sections.join("\n\n----------\n\n") + "\n");
