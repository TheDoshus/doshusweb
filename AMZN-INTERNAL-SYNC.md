# AMZN-INTERNAL-SYNC.md — Amazon-internal Printmon mirror tracker

Doshus hosts the **handcrafted Printmon pages** on the Amazon internal network as a mirror
of `public/amazon/printmon/`. He syncs by hand (ctrl+H find/replace), so this file tracks
every external change that needs re-applying internally. Agents: **append a row whenever a
change touches something in the "must sync" column.** Doshus clears rows after syncing at work.

## Scope rules

| Stays external only (never mirror) | Must sync to internal |
|---|---|
| Zephyy chat orb + all generation flows | Page layout changes on handcrafted pages |
| Theme gallery + generated themes + RTDB anything | Toolbar / button / dropdown changes |
| Firebase, analytics, anything networked | Shared CSS the handcrafted pages consume |
| | New links between printmon pages |

Note: many links differ on the internal copies (different hosts/paths). Doshus will provide
an example internal page so agents can flag exact strings to ctrl+H — until then, list the
external-side change and mark the link caveat.

**Wording rule (2026-07-17):** user-facing copy says **theme/themes**, never skin/skins, on
BOTH sides (Doshus ctrl+H'd the internal set post-sync; external swept to match same day).
Write new quips/tooltips/labels with "theme" wording from the start. Exception: the
PrintmonGenerator.js prompt-cleanup regex keeps `skin` as a stopword (users still type it).

## Pending sync items

| Date | Change | Files touched (external) | Notes for internal edit |
|---|---|---|---|
| 2026-12-21 | **Trim whitespace characters** works: the box never trimmed anything, so text typed or pasted with a space or tab at either end printed with it (label prints and every sticker). Same file on all 36 pages, no page edits | `js/PrintmonPrinter.js` | In the internal `PrintmonPrinter.js`, four ctrl+H and one short function. 1) The 6 lines of `function trimTextField(barcode, text) { … }` become 3: `function trimTextField(text) {` / `return document.getElementById("nowhitespace").checked ? text.trim() : text;` / `}`. 2) `var barcode = document.getElementById("barcodedata").value;` → `var barcode = trimTextField(document.getElementById("barcodedata").value);` 3) `var text = document.getElementById("displaytext").value;` → `var text = trimTextField(document.getElementById("displaytext").value);` 4) `trimTextField(barcode, text);` → nothing (delete the line). 5) `trimTextField(printString, printString);` → `printString = trimTextField(printString);` Each find string is in the file once. If yours has no edits of its own, copying the external file whole does the same: nothing in it is external-only. Check: tick the box, print ` TEST ` with a space on each side; it prints without them |
| 2026-11-13 | **ChatOPS** strip button added to the 8 theme pages that lacked it (same button, tooltip and spot as the other 13: right after the Doshus.NET dock, before Outlook); **Christmas 2023** gets the Tote Arcs + Download Bookmarks block every other classic has (after the ASIN Print), and its sheet gains a `button3` rule in its own palette; its `.grid-container` drops the unused `grid-template-columns: repeat(3, 33%)` so the buttons run full width like Christmas 2024's | `TheDoshusPrintmon2{Butterfly,Chiikawa,Glass,OP,Solo,Strawberry,Jimin,Suga}.html`, `Printmon2DoshusChristmas.html`, `css/older/Christmas.css` | ChatOPS: paste `<button onclick="window.open('https://chatops.aces.amazon.dev/')" class="scroll-button" data-tooltip="A ChatGPT-like assistant that answers questions about warehouse operations and more">ChatOPS</button>` above the Outlook button on those 8 internal pages. Christmas: copy the two `grid-container` divs from Christmas 2024's internal page (this side closes them `</button3>`; yours may say `</button>`, both render), then the `button3`/`button3:hover` rules and the `.grid-container` line removal from external `css/older/Christmas.css` (internal path may differ) |

## Synced history

| Date | Change | Files touched (external) | Notes | Synced |
|---|---|---|---|---|
| 2026-11-13 | **Jimin + Suga (BTS) themes** ported from Doshus's internal pages: listed after Howl's Moving Castle / StrawberryShortcake in every Swap Themes dropdown and in the RANDOM 🎲 pool; theme CSS byte-identical to internal `css/P2/` | new `TheDoshusPrintmon2{Jimin,Suga}.html`, `css/newer/2{Jimin,Suga}.css`; 32 pages + `template.html`; `Printmon2Doshus.html` | internal was the source; Doshus confirmed every internal page already lists both | 2026-11-13 |
| 2026-11-13 | External-only link repairs: the doubled `drive-render…comhttps://` Printmon2LATEST host (28 pages, from 9dd7cc1); ARCs photo preload now the drive-render URL the modal shows (12 pages + `template.html`), Glass's modal image likewise; Corners → drive-render (Butterfly, Strawberry); AIO/TMB/orb links written one way on every page; Butterfly + Strawberry labels Glass / StrawberryShortcake | 32 pages + `template.html` (all but OP and Solo) | **no sync needed**: internal links are relative `/view/…` on drive-render | n/a |
| 2026-10-10 | Zephyy's orb dock styles moved out of `css/zephyy-orb-embed.css` into a new `css/zephyy-orb-dock.css`, linked on the 31 strip pages + `template.html` + `gallery.html` (orb is external-only) | 31 pages, `template.html`, `gallery.html` | **no sync needed**: internal pages carry no Zephyy dock | n/a |
| 2026-10-10 | A comment in `css/swapbtn.css` names the renamed `zephyy-orb.css` (was `zephyy-chat.css`) | `css/swapbtn.css` | comment only, **no sync needed** | n/a |
| 2026-07-17 | **Glassy orb core**: Zephyy's orb is now translucent glass (see-through gradient + sheen + backdrop blur + inset shadows) instead of the solid purple ball; hover glow keeps the insets. Gallery iframe 80% zoom is external-only (gallery never mirrors) | `css/zephyy-orb-embed.css` (core + hover + mobile-dot/expanded blocks) → internal equivalent lives in swapbtn.css orb section | synced via Quick Suite prompt (batch 3) | before 2026-09-27 (date not recorded) |
| 2026-07-17 | Swap dropdown matches the theme: accent-tinted glass panel, pastel links, themed border/glow/scrollbar, slide-down overshoot animation; `--_swap` moved up to `.dropdown2` | `css/swapbtn.css` | synced via Quick Suite prompt (batch 2) | 2026-07-17 |
| 2026-07-17 | Swap Themes button matches each theme page: swapbtn.css routes through `--swap-accent`/`--swap-glow`/`--swap-ink` (gold fallback; generated pages via `--pm-hue1`); accent blocks prepended to all 31 theme css files | `css/swapbtn.css`, 14 `css/older/*.css`, 17 `css/newer/2*.css` | synced via Quick Suite prompt (batch 1) | 2026-07-17 |
| 2026-07-17 | 5 feedback quips appended to the orb tooltip pool (24 total): theme feedback/requests + tampermonkey script ideas | `js/swap-img.js` | Doshus pasted the quips internally same day | 2026-07-17 |
| 2026-07-17 | skin→theme wording sweep external-side (awareness only — internal already renamed) | 31 pages, `template.html`, `js/swap-img.js`, `gallery.html`, `js/PrintmonGallery.js` | no sync needed | n/a |
| 2026-07-17 | Wallpaper pools ported FROM internal: GTA 49 rockstargames stills/videos (both GTA pages; VI keeps rockstarintel webp; internal path `media/printmonWallpapers/GTA/` vs external `/amazon/printmon/media/wallpapers/GTA/`), Glass +12 pixabay `_large.mp4` | `TheDoshusPrintmon2GTA.html`, `Printmon2DoshusVI.html`, `TheDoshusPrintmon2Glass.html` | internal was the source | n/a |

_(rows move here once applied internally, with sync date)_

**✅ Full sync applied 2026-07-17** via Quick Suite + manual ctrl+H (everything below in one
pass); internal additionally renamed skin→theme wording (see divergence note above).

| Date | Change | Files touched (external) | Notes for internal edit | Synced |
|---|---|---|---|---|
| 2026-07-12 | 5 handmade skins ported as generator bases — handcrafted pages themselves untouched, **no sync needed** (listed for awareness) | `css/`, `template.html` | — | n/a |
| 2026-07-12 | **Zephyy gallery orb** added beside Swap Themes button; "Theme Gallery 🖼️" link removed from dropdown; glassy tooltip restyle landed same day → cache-busters are now `?v=orb2` on swapbtn.css/swap-img.js refs | all 32 printmon pages (`template.html` + handcrafted), `css/swapbtn.css` (orb + glassy tooltip styles appended), `js/swap-img.js` (quip rotator appended) | ctrl+H strings: add `<a class="zephyy-orb" ...>` after the Swap Themes button OR skip entirely — orb links to the **external** gallery, which internal machines may not want. Dropdown gallery-link removal + `?v=orb2` cache-busters apply either way. | 2026-07-17 (as superseded by 07-16 orb) |
| 2026-07-12 | Missing theme dropdown entries added (Butterfly self-link; Butterfly on Strawberry; Halloween, Melody, One Piece, Solo Leveling, and Toki Doki on legacy Doshus pages) | `TheDoshusPrintmon2Butterfly.html`, `TheDoshusPrintmon2Strawberry.html`, all 14 `Printmon2Doshus*.html` pages with swap dropdowns | Apply the same ctrl+H anchor additions to the internal copies; preserve each dropdown's existing ordering and internal-only link variants. | 2026-07-17 |
| 2026-07-13 | Link repairs: Kuromi's Printmon2LATEST href was a mangled double-URL (two URLs concatenated) — fixed; Butterfly + Strawberry Printmon2LATEST normalized from `drive.corp` to canonical `drive-render.corp` | `TheDoshusPrintmon2Kuromi.html`, `TheDoshusPrintmon2Butterfly.html`, `TheDoshusPrintmon2Strawberry.html` | **Check the internal copies for the same defects** — the Kuromi double-URL bug likely exists there too. Host normalization: Doshus decides whether internal copies follow (their link variants may differ intentionally). | 2026-07-17 |
| 2026-07-15 | **Orb relocated**: dock above the Doshus.NET scroll button (18 strip pages); classics keep orb beside Swap Themes externally, SKIP orb internally (no strip); tooltip now position:fixed via swap-img.js; `?v=orb3` external-only | all strip pages, `css/swapbtn.css` (dock block), `js/swap-img.js` (positioning) | superseded by the 2026-07-16 batch | 2026-07-17 (skipped straight to 07-16) |
| 2026-07-16 | **Orb rebuilt + repositioned (final: ABOVE the button)**: now the shared component doshus.net uses sitewide — spinning whorl avatar in a darker-purple core, floating absolutely ABOVE the Doshus.NET button (dock wraps the button in flow so it stays aligned with siblings; below-button iterations hid the tooltip in the strip and grew a scrollbar), tooltip pops up above the strip via JS position:fixed on one line (nowrap + viewport clamp; hover scale moved off the tip's parent — a transformed ancestor hijacks position:fixed), CSS hover fallback gated `@media (hover: hover)` so touch can't re-trigger the clipped absolute version (touch: show on touchstart, auto-clear ~1.6s after touchend), quip pool 6→19; markup switched from `<a class="zephyy-orb">` to the `zephyy-orb-sitewide-wrapper printmon-dock` block; **all `?v=` cache-busters dropped sitewide** (internal was already bare). External pages also reference `../../css/zephyy-orb-embed.css` — internal does NOT mirror that file; the needed rules are inlined into the swapbtn.css payload | all strip pages, `css/swapbtn.css` (old orb block replaced), `js/swap-img.js` (orb IIFE replaced: quips + whorl injection + above-positioning + touch lifecycle) | Applied via the Quick Suite prompt (2026-07-16 batch) in Quick Suite; classics stayed orb-free internally | 2026-07-17 |
