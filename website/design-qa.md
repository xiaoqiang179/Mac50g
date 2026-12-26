# Mac50g website visual review

The production build was checked in the in-app browser on 2026-12-22. The
[Zed homepage](https://zed.dev/) informed the dark palette, thin borders, serif headings,
and layout of application screenshots. Mac50g supplied the content, icon, and screenshots.

| Page | Browser capture | Viewport and state |
| --- | --- | --- |
| [Chinese](http://127.0.0.1:4173/Mac50g/) | [Chinese first screen](qa/home-zh.jpg) | 988 × 921, dark, workspace, top of page |
| [English](http://127.0.0.1:4173/Mac50g/en/) | [English first screen](qa/home-en.jpg) | 988 × 921, dark, workspace, top of page |

![Chinese first screen](qa/home-zh.jpg)
![English first screen](qa/home-en.jpg)

## Layout and details

- Compared both pages at 988 × 921 CSS pixels. The reference used device pixel ratio 2,
  captured at CSS size. Mac50g used ratio 1 with the same output size for a 1∶1 comparison.
  Additional checks covered 1280 × 720, 390 × 844, and 320 × 740.
- Desktop navigation was 58 pixels high, with a maximum content width of 1120 pixels.
  One workspace with two action buttons replaced the reference's two product areas.
  The main screenshot kept all three columns with a 12-pixel radius and the grid and
  shadow outside the image.
- Headings used IBM Plex Serif 300 italic, a Song-style Chinese fallback, 1.25 line
  height, and slightly tighter tracking. Body text used the system font with smoothing.
  Small indices used IBM Plex Mono. English wrapping, Chinese punctuation, the mobile menu,
  and key names showed no clipping or overlap.
- Backgrounds were `#101115` and `#fbfbfc`. Primary buttons used muted blue with a thin
  double border. Arrows or outlines indicated selection. Low-contrast ticks and grid lines
  left the colors of the calculator body and LCD intact.
- Two 2724 × 1810 images came from isolated AppKit windows. The HP 50g plotted and printed
  the same function in both. Formula, waveform, and output were checked directly. All 80
  LCD pixel rows matched across languages. The icon came from the bundle. Calculator and
  plot details from the same window showed no obvious compression blocks or transparent
  edges when enlarged. The site distinguished v0.2.0 installation from source features.

## Findings and retests

1. **P2, zoom reduced the image size, resolved.** On a 390-pixel phone the original
   dialog shrank a roughly 336-pixel screenshot to about 165 pixels. A separate scroll
   region now centers the calculator and allows horizontal swipes. Retesting confirmed
   readable keys and LCD. Fit-to-window showed all three columns. Desktop zoom increased
   the image from roughly 904 to 1199 pixels wide.
2. **P2, repository link missing from mobile navigation, resolved.** At 390 pixels the
   revised menu showed GitHub and three internal links.
3. **Interaction checks passed.** Language links, theme persistence, three product views,
   the four-step demo, download dialog, FAQs, and return to top worked. Both pages opened
   directly under the project subdirectory. The browser reported no script warnings or
   errors. Checks covered the download targets only. No installation or deployment ran.

**Result on 2026-12-22** — Passed with no open P0, P1, or P2 findings. Physical touch
input and the live Pages domain remained for release verification.
