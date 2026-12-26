# Third-party code and notices

Mac50g includes and adapts source code from Emu48 Plus. Sebastien Carlier,
Christoph Gießelink, and other contributors developed Emu48. The relevant source files
retain their original copyright notices.

Emu48 is distributed under the GNU General Public License, version 2 or any later version.
Mac50g uses the same terms. See `COPYING` for the full license.

## Emulator and printer

Mac50g ports the Saturn core, memory, flash, RPL, timers, and infrared communications from
Emu48 Plus. It adapts KML skins, keyboard handling, and host interfaces. The built-in
printer ports the byte protocol, paper roll, and glyph bitmaps from Christoph Gießelink’s
HP82240B. The files retain the original credits and notes on modifications.

## Keyboard

The 50 regular HP 50g key contacts were checked against Carl Reinke’s Calypso 2K
`calypso2k.kml` (Copyright 2019 Carl Reinke, GPL-2.0-or-later, commit
`a36b6043ae837ae7d9f105bde17934f22339b4b4`). ON has an independent wake line.
Early comparisons also used Eric Rechlin’s Real Calcs 3.0. The app includes no skins
or ROMs from these sources.

The classic Saturn memory map, timing, display, and ordinary stack reads for the HP 48GX
adapt `FILES.C`, `ENGINE.C`, `MOPS.C`, `TIMER.C`, `DISPLAY.C`, and `RPL.C` from
Emu48 Plus SP67. The 49 key positions and matrix contacts were checked individually
against Eric Rechlin’s [Real Calcs 3.0](https://www.hpcalc.org/details/3684) and
[x48’s buttons_gx](https://github.com/czodroid/x48/blob/main/src/x48_x11.c#L455-L577)
(Copyright © 1994 Eddie C. Dost, GPL version 2 or later). AppKit draws the native
keyboard. No x48 interface code, Real Calcs bitmaps, KML, KMI, or firmware is embedded.

## Fonts

The default keyboard’s `KeyLegends.svg` uses the following typefaces. The app embeds the
SVG outlines of the legends and distributes no font files.

- [Latin Modern Math](https://ctan.org/pkg/lm-math) 1.959, © 2012–2014 B. Jackowski,
  P. Strzelczyk, and P. Pianowski (on behalf of TeX Users Groups), under the
  [GUST Font License](https://tug.org/fonts/licenses/GUST-FONT-LICENSE.txt).
- [Fira Sans](https://github.com/bBoxType/FiraSans) 4.301, © 2012–2018 The Mozilla
  Foundation, Telefonica S.A., Carrois Corporate GbR, and bBox Type GmbH, under the
  [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/).

## Licenses and source code

Bundled dependency licenses retain their respective credits and terms. Releases provide
the complete corresponding source for the same version alongside the DMG.
`SOURCE_MANIFEST.txt` in the release bundle identifies the source archive, Git commit,
and checksum.

HP calculator ROMs are separate from this project and are never distributed with the app.
Supply a ROM you have the right to use. Personal `.mac50g` documents and recovery copies
contain the complete firmware and calculator data. Check their contents and your rights
to redistribute firmware before sharing.
