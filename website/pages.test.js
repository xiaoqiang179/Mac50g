import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { release, zh } from "./src/copy.js";
import { en } from "./src/english.js";

const pages = [[en, "en", ""], [en, "en", "en/"], [zh, "zh-Hans", "zh/"]];
const assets = readdirSync("dist/assets");

// The same build serves the Worker at / and GitHub Pages at /Mac50g/.
for (const base of ["/", "/Mac50g/"]) {
  const root = new URL(base, "https://example.org");
  const destinations = { en: root.href, "zh-Hans": new URL("zh/", root).href, "x-default": root.href };
  for (const [copy, lang, path] of pages) {
    test(base + path + " selects " + lang + " and links to both canonical pages", () => {
      const html = readFileSync("dist/" + path + "index.html", "utf8");
      const page = new URL(path, root);
      assert.ok(html.includes('<html lang="' + lang + '"'));
      const title = html.match(/<title>(.+)<\/title>/)[1];
      const description = html.match(/<meta name="description" content="([^"]+)"/)[1];
      for (const text of [title, description, copy.title, copy.images[0]]) {
        assert.equal(/\p{Script=Han}/u.test(text), lang === "zh-Hans", text);
      }
      const canonical = html.match(/rel="canonical" href="([^"]+)"/)[1];
      assert.equal(new URL(canonical, page).href, destinations[lang]);
      const links = [...html.matchAll(/rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)];
      assert.equal(links.length, 3);
      const alternate = Object.fromEntries(links.map(([, name, url]) => [name, new URL(url, page).href]));
      assert.deepEqual(alternate, destinations);
      assert.ok(alternate[copy.locale] && alternate[copy.locale] !== alternate[lang]);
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
}

test("English and Chinese pages have matching content, demo steps, and screenshots", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of ["nav", "steps", "start", "faqs", "images", "captions"]) {
    assert.equal(zh[key].length, en[key].length);
    assert.ok([...zh[key], ...en[key]].flat().every(text => text.trim()));
  }
  assert.equal(en.steps.length, 4);
  assert.equal(zh.images.length, 4);
  assert.equal(zh.images.length, zh.captions.length);
  for (const copy of [en, zh]) {
    assert.match(copy.images[1], /QWERTY/);
    assert.match(copy.captions[1], /QWERTY/);
  }
  assert.match(release.dmg, /\/download\/v([\d.]+)\/Mac50g-\1\.dmg$/);
  assert.ok(release.notes.endsWith("/" + release.tag));
  for (const name of readdirSync("src/media")) {
    const stem = name.split(".")[0];
    const output = assets.find(file => file.startsWith(stem + "-"));
    assert.ok(output, name);
    assert.deepEqual(readFileSync("dist/assets/" + output), readFileSync("src/media/" + name));
  }
});

test("Build includes only static site files and the font and component notices", () => {
  const notices = readFileSync("dist/THIRD-PARTY.txt", "utf8");
  for (const item of ["@fontsource/ibm-plex-mono", "@fontsource/ibm-plex-serif", "@base-ui/react", "lucide-react"]) {
    assert.ok(notices.includes(item));
  }
  for (const file of readdirSync("dist", { recursive: true })) {
    if (statSync("dist/" + file).isDirectory()) continue;
    assert.match(file, /^(?:(?:(?:en|zh)\/)?index\.html|THIRD-PARTY\.txt|assets\/[^/]+\.(?:css|js|woff2?|jpg|png))$/);
  }
});
