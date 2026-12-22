import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { release, zh } from "./src/copy.js";
import { en } from "./src/english.js";

const root = new URL("https://example.org/Mac50g/");
const pages = [[zh, "zh-Hans", ""], [en, "en", "en/"]];
const assets = readdirSync("dist/assets");

// 从部署地址解析资源，防止首页正常而二级入口或换域后的静态资源失效。
for (const [copy, lang, path] of pages) {
  test(lang + " 入口和语言链接均在项目子目录内", () => {
    const html = readFileSync("dist/" + path + "index.html", "utf8");
    const page = new URL(path, root);
    assert.ok(html.includes('<html lang="' + lang + '"'));
    assert.ok(html.includes('hreflang="' + copy.locale + '" href="' + copy.otherPage + '"'));
    const other = pages.find(([, language]) => language === copy.locale);
    assert.equal(new URL(copy.otherPage, page).href, new URL(other[2], root).href);
    const urls = Array.from(html.matchAll(/(?:href|src)="([^"]+)"/g), match => match[1]);
    assert.ok(urls.some(url => url.endsWith(".css")));
    assert.ok(urls.some(url => url.endsWith(".js")));
    for (const url of urls) {
      assert.match(url, /^\.\.?\//);
      const resolved = new URL(url, page);
      assert.ok(resolved.href.startsWith(root.href));
      assert.ok(statSync("dist/" + resolved.href.slice(root.href.length)).size > 0 || url.endsWith("/"));
    }
  });
}

test("中英文内容、演示步骤和产品截图一一对应", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of ["nav", "steps", "start", "faqs", "images", "captions"]) {
    assert.equal(zh[key].length, en[key].length);
    assert.ok([...zh[key], ...en[key]].flat().every(text => text.trim()));
  }
  assert.equal(en.steps.length, 4);
  assert.equal(zh.images.length, 3);
  assert.match(release.dmg, /\/download\/v([\d.]+)\/Mac50g-\1\.dmg$/);
  assert.ok(release.notes.endsWith("/" + release.tag));
  for (const name of readdirSync("src/media")) {
    const stem = name.split(".")[0];
    const output = assets.find(file => file.startsWith(stem + "-"));
    assert.ok(output, name);
    assert.deepEqual(readFileSync("dist/assets/" + output), readFileSync("src/media/" + name));
  }
});

test("发布目录只包含站点静态文件，随附字体和组件许可", () => {
  const notices = readFileSync("dist/THIRD-PARTY.txt", "utf8");
  for (const item of ["@fontsource/ibm-plex-mono", "@fontsource/ibm-plex-serif", "@base-ui/react", "lucide-react"]) {
    assert.ok(notices.includes(item));
  }
  for (const file of readdirSync("dist", { recursive: true })) {
    if (statSync("dist/" + file).isDirectory()) continue;
    assert.match(file, /^(?:index\.html|en\/index\.html|THIRD-PARTY\.txt|assets\/[^/]+\.(?:css|js|woff2?|jpg|png))$/);
  }
});
