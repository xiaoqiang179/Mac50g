# Mac50g product website

The site uses React, Vite, Tailwind CSS, Base UI, and Motion. Separate static entry
points serve Simplified Chinese and English. The URL selects the language. The build uses
relative paths and bundles fonts and images. Previewing the site needs no emulator or
model service.

## Local preview

Start in the repository root. The publishing workflow uses Node.js 24 and npm.

```sh
cd website
npm ci
npm run build
npm test
npx wrangler dev --local --port 8787
```

Check the [English home page](http://127.0.0.1:8787/), the
[Simplified Chinese page](http://127.0.0.1:8787/zh/) and the
[legacy English URL](http://127.0.0.1:8787/en/). Both English URLs point
to the project root as the canonical page. The language switch uses the alternate
link in each page's metadata. During development, use `npm run dev`
under `website/`. Rebuild before running tests because they inspect `dist/`.

## Cloudflare Workers Static Assets

The [Wrangler configuration](wrangler.jsonc) publishes only `website/dist/`.
It needs no Worker script. Keep installers and release notes on GitHub Releases.
Run `npx wrangler deploy --dry-run` from `website/` to validate the configuration.

The `mac50g` Worker tracks `xiaoqiang179/Mac50g` in
[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/).
The following settings live in **Settings → Build**.

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Preview builds for other branches | Disabled |
| Root directory | `website` |
| Build command | `npm run build && npm test` |
| Deploy command | `npx wrangler deploy` |
| Build watch paths (include, from the repository root) | `website/*` |

Wrangler declares the [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
and keeps the [workers.dev URL](https://mac50g.yqsun1999.workers.dev/) available.
Both serve the same production deployment. After a deployment, check the
[English homepage](https://mac50g.sunware.dev/), [Chinese page](https://mac50g.sunware.dev/zh/)
and [English alias](https://mac50g.sunware.dev/en/). Verify the screenshots,
language links and download dialog on each page.

## GitHub Pages fallback

To preview the project path locally, run
`npm run preview -- --host 127.0.0.1 --port 4173 --base /Mac50g/` in `website/`.

1. Push the website and the [publishing workflow](../.github/workflows/pages.yml) to
   the repository's default branch.
2. For the first deployment, open **Settings → Pages → Build and deployment** and set
   **Source** to **GitHub Actions**.
3. Under **Actions → Publish Mac50g website → Run workflow**, choose the branch and
   start the workflow manually. After the build and tests pass it uploads only `website/dist/`.
4. Open the URL reported by the deployment job. Visit the project root, `zh/` and `en/`,
   refresh each, and check the main screenshot, language switch, download links and mobile navigation.
   Repeat steps 3 and 4 for later updates.

See [custom GitHub Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Maintenance

- [Chinese content and release metadata](src/copy.js) and [English content](src/english.js)
  share image assets and download details. Check the version, installer filename, signing
  status, supported models, and first import against the corresponding GitHub release.
- The [screenshots](src/media/) come from Mac50g. Keep window dimensions, plot ranges,
  and paper output consistent between languages. The HP 50g is in RPN mode and radians.
  It plots `SIN(3*X)*COS(X/2)` with x from −3.25 to +3.25 and y from −1.25 to +1.25.
  The paper detail depends on the left column width. Recheck its crop after layout changes.
- [Visual checks](design-qa.md) and preview images stay in the website source. The
  published build includes only static pages, assets, and dependency licenses.
