# UI-SPEC.md — the board layout

Doshus's layout for pages and apps: a **board** of **panels** on a fine grid that every visitor
can move, resize, hide and bring back, fluid from a folded phone to a wide monitor, saved per
visitor. This spec is the layout and its feel only. The look is a layer each host applies on
top (doshus.net's cosmic glass, Aether's own vibe), and so are the host's security and build
rules. Hosts are listed under [Implementations](#implementations).

**No-framework principle (`doshusweb`):** Keep the site durable, buildless, and CSP-safe.
Use native platform features first (`<dialog>`, Popover, `@container`, `scroll-snap`, `oklch()`,
plain ES/DOM JS) — no frontend frameworks, CSS Play CDNs, or black-box UI packages/Pro tiers.
When adding a primitive, use kits like `shadcn/ui`, `Vanilla UI`, and `Web Awesome` as
**anatomy, API, and accessibility references**, then build only what we need in our own
tokens (`css/shared.css`).

## Markup

```html
<div class="board" data-board="nexus">                 <!-- name = the saved-layout key -->
  <article class="panel" id="dev-core" data-accent="finance"
           data-x="1" data-y="1" data-w="12" data-h="21"> <!-- grid cells, counted from 1 -->
    <header class="panel-head"><h2>Dev Core</h2></header>
    <div class="panel-body">…any content…</div>
    <footer class="panel-foot">…status line…</footer>
  </article>
  <figure class="panel panel-media" id="meme-1" data-accent="lounge"
          data-x="13" data-y="14" data-w="6" data-h="8" aria-label="Meme slot 1">
    …content another script owns (a video, an embed)…
  </figure>
</div>
```

| Part | Job |
|---|---|
| `.board[data-board]` | The grid. Its name keys the saved layouts. `data-surface="clear"`: no glass and no frame until a panel is reached for (a page that floated on its background); `data-tall`: a panel may be as tall as what it holds, past one screen (a page that reads top to bottom), its defaults flow as the page did (§ Layout, Three tiers) and a visitor can't make a panel smaller than what it holds (§ Sizes); on one panel, that panel alone may be that tall (Nexus's Dev Core) |
| `.panel[id]` | One widget. `data-x`/`data-y` place it and `data-w`/`data-h` size it, in cells, for the wide layout; `data-mid` and `data-phone` ("x y w h") do the same for those tiers, on every panel of the board or none. `data-scroll` makes it a window onto a list: its default keeps its cells' height (the rest scrolls inside; in a tier the engine flows, its wide height), unless it shares a row with a panel that grows; a visitor who makes it taller sees more, and Fit shows as much as the board's tallest allows. The `id` is how a saved layout finds it, so never rename one casually |
| `data-accent` | Picks the panel's accent from the host's palette; everything in the panel reads `--accent` |
| `.panel-head` / `-body` / `-foot` | Title row (a grab bar), content that scrolls when the panel is smaller than it, status line. All optional. A body's content sits in elements stacked in flow, top to bottom (no bare text, `display: contents`, `order` or reversed flow, auto margins or stretched children): the engine reads the body's height off their extent |
| `.panel-media` | A headless panel whose content another script owns; it gets a grab strip over its top-left, clear of the player's own buttons. Its picture stretches to the panel's shape and a video keeps its own, centered; on a clear board the panel is its frame (a 2px border in its accent, 8px in) and its slot carries no label |
| `.board` in a `.panel-body` | A board in a panel: the panel's blocks, each a panel of its own, move, resize, hide and save within it as the panel's do on the page (§ Boards in a panel) |

The markup holds only content. The engine adds every control (grab dots, resize handles, the
snap ghost, collapse ▾, ✕, Add widget, Reset), and without the engine the panels still flow as
plain blocks. What a panel holds answers to the panel's own width, never the window's, since a
visitor can make any panel narrow: content styles itself with container queries
(`@container panel (…)`, `cqi` units; the head, body and foot are the containers, and a media
panel's content is sized by the script that owns it), not viewport media queries. The head does
the same: a narrow one drops its icon, and narrower still the title takes a line of its own
under the controls, so it never gets crushed.
**Browse and Edit.** A board is browsed by default: no ✕, grab dots, resize edges, grab strip or
move/collapse buttons float over what a panel holds, none can be pressed or reached with Tab, a
head is no grab bar, and a press never starts a drag (so links, buttons, Spotify and memes take
every click). The page's bar carries one **Edit layout** button (`.board-edit`, `aria-pressed`;
only a page board's bar has one, a board in a panel has none) that sets `data-board-edit` on
`<html>`: one attribute for every board on the page, nested boards and Finance Hub's slides
included, so each slide's button shows the same state. In Edit the button reads **Done**, and
Escape (when no drag, resize or open Add menu holds it) leaves too. Only then do the controls,
the drag and resize cursors, the corner, and the handle-only hover glow (the head, grab strip or
dots, never the panel's body) come back, and drag, resize and the keyboard's move and resize
grips answer. A **collapsed** panel keeps its ▾ in browse, so none is ever trapped shut; its ✕
waits for Edit. In Edit, a headed panel's tools sit at its top right, [▾] [✕] side by side; a
headless panel's (a meme's) ✕ sits at its top left, the keyboard grip under it, so a video's own
buttons keep the top right clear.
The board's bar (Edit layout, Add widget, Reset) sits right above the board unless the page gives it a home:
an empty `<div data-board-bar="nexus">` anywhere on the page (doshus.net puts it in the hero). A page with several boards (Finance Hub's slides) can home all their bars in one spot and show only the current board's: a bar marked `hidden` stays hidden.

**Boards in a panel.** A panel's body can hold a board of its own (`<div class="board" data-board="home-finance">` and its panels, the blocks), and its blocks are arranged within that panel exactly as panels are on the page: moved, resized, hidden, by pointer, touch and keys, each tier saved under its own name. A block is one: grabbing it never grabs its panel, pointing at a panel shows its controls and not its blocks', and the panel holds its board as it changes (grown to hold blocks moved lower, measured again with the rest of the page unless the page's layout is the visitor's own, arranged this visit; held as it was otherwise unless it held just its board). The inner board's tier is its own width's (its panel's body: 12 columns from 1080px down, 6 from 640px), so a visitor who narrows the panel gets the board's smaller layout, swapped in once they let go (meanwhile the blocks it had, fitted into the new grid, the panel holding them as they go), and within a tier it measures again once its width rests, not on every step of a window swept across; a page can move those widths to where its panel's content used to flip, with `--cols` (24, 12, 6) in its own container queries (doshus.net's Finance box stacks its blocks from 770.5px). Content inside a block answers to the block, unless the page queries the panel's body by a container name of its own (doshus.net's boxes: `box`); what can collide when its block is squeezed (doshus.net's site cards) answers to the block. A block made taller than what it holds holds it in its middle (what's too tall for it scrolls from its top). Its Add widget and Reset (＋, ↺) sit with its panel's tools. A block has no head and holds content to its edges, so nothing of the board's covers what it holds: its grab strip only holds its tools, and the block answers a press on the strip's band itself (on what it holds, a picture too) unless it's on a control (a link, button, field or label), taking the pointer only once it moves, so a click lands on what it pressed; an embed keeps its own presses, and the block's dots move it (any frame lets a press on them through until it lifts or ends). A press that waits on a block hears its pointer anywhere, so one flicked out of the block and let go elsewhere ends. Its thin edges tile the gutter beside it, each its own margin and border, so a neighbour's meets it there and neither covers the other. Its ✕ and corner still sit on what it holds: a pointer sees them as it reaches the block, but while a finger or pen is in use (a touch screen, or a touch laptop's last press) they'd be live unseen, so then they wait unseen and untouchable until a finger picks the block (holding it, or having set it down, until a press lands elsewhere). A block carried by a pointer stays under it, whether or not its panel's blur or a transform places a fixed element from the panel. The page's Reset resets every block too and its Undo puts them back; a panel's ↺ resets only its own blocks (Doshus, 2026-10-17).

## Layout

- **Three tiers, three layouts.** Wide: 24 columns of 2rem rows. Mid (up to 1080px: foldables
  opened, tablets): 12 columns. Phone (up to 640px): 6 columns. Each tier has its own default
  and its own save, and the board swaps between them live as the window crosses a tier (a
  foldable opening or closing). The wide default is the markup's cells (so is a smaller tier's, where the page gives every panel its `data-mid` or `data-phone` cells), each row grown to its tallest content where the window wraps it taller than the cells allow (panels sharing a row's top and height grow together, a meme or a list among them counting at its height). On a `data-tall` board a row is as tall as what it holds at the window's width, shorter included, and each panel keeps the gap its cells give it under the lowest of the panels right above it in its columns: the page flows as it did at any width, and the cells are exact where they were measured (the Lounge's and the home page's at their reference sizes). Until a visitor arranges the board, defaults are measured again as fonts and pictures arrive and when the window's width changes within a tier (never on height alone, so a phone's toolbar hiding mid-scroll moves nothing; one skipped while the board was arranged runs once it's back at its default), and a panel scrolled inside keeps its place; while it measures, the board keeps its height, so a page scrolled to its end isn't cut short under the visitor (a browser clamps the scroll then, and Firefox leaves it clamped). A page script that changes what a panel holds after it loads (content fetched later, a block it hides) fires a `load` event on what it changed, as a picture would. A layout saved on an earlier visit is fitted again from the save on the same cues, until the visitor arranges something this visit: its first fit measured with the fallback fonts, which can hold a tall panel short of what it holds. Otherwise the mid default flows
  the wide layout onto half the columns: every panel half the row, or all of it if it spans
  three quarters or more of the wide row, so a row holds two panels or one; each as tall as its
  content, media keeping its wide height, in the highest free spot in reading order (a half-width
  panel can fill the gap beside an earlier one, so it may read one place early). The phone
  default stacks every panel full width in the wide reading order, each as tall as its content,
  media a little over half the screen, with 2rem between panels (the wider tiers keep 1rem) and
  1.5rem to the screen's edge.
- **Sizes.** No narrower than `--min-cols` (4 of 24 wide, 4 of 12 mid, 3 of 6 phone; a page can raise it), no
  shorter than its head and foot plus a few lines of body, no taller than one screen (on a
  `data-tall` board or a panel marked `data-tall`, than the larger of one screen and what it holds; a hidden panel keeps its height). Content scrolls inside a panel that's smaller than it. On a `data-tall` board a visitor can't make a panel smaller than what it holds: no shorter than its content at its width, no narrower than its title's longest word, and one that held exactly its content keeps holding it as it's made wider or narrower (a list or a meme keeps its own sizes).
- **Free placement.** A panel stays wherever it's dropped, gaps and all; nothing floats up on
  its own. Where it lands decides what moves:
  - dragged upward onto a panel with free space above it, that panel rises out of the way;
  - onto the upper half of a panel that starts above it, it takes that panel's place (a swap,
    which is how a narrow stack reorders);
  - onto the lower half of one, it tucks in underneath;
  - anything else it lands on is pushed straight down.
- **Resizing** stops at a panel that starts above (nothing is pushed up) and pushes down
  anything else it grows into.
- **Fit.** Double-clicking a panel's resize corner (or Enter on it) gives it the height its
  content needs at its width; a media panel takes its picture's shape inside its frame.
- **Collapse.** ▾ shrinks a panel to its title bar and back. The title keeps to one line there
  (cut with … when it's long), so the bar is the same height at any width. The space below stays as it was
  (nothing floats up); opening it again pushes down whatever has moved in. A headless media
  panel has no title bar, so no ▾. A page can start a panel collapsed (`data-collapsed`, as a closed fold
  converts): its `data-h` counts the title bar's rows (what the markup lint checks for overlaps; the engine measures the bar itself), and it opens to fit its content. A panel with no title bar ignores it.
- **Hide and bring back.** ✕ hides a panel and leaves its gap; Add widget (shown only in Edit, and only while a
  panel is hidden) brings it back to its spot. Reset (shown, in browse as in Edit, once the layout, or a board's in one
  of its panels, differs from its default) returns the board and every board in its panels to
  their defaults; a board in a panel gives up its save in every tier, since its tier can change
  as its panel goes back to its default width. It then offers Undo reset while that would put
  anything back: each board as it was, saves and all, until that board's next change (one changed since keeps its change and gives up its saves in
  the other tiers, and a panel's own pending Undo gives way to the page's).
- **Saving.** Per browser, in `localStorage` under `board:<name>` (wide), `board:<name>:mid`
  and `board:<name>:phone`, each panel's cells, hidden and collapsed state, versioned and
  stamped with the grid's column count, so an old save never breaks a new board (one made on
  another grid is set aside). Where storage is blocked or full, the saves last the visit instead. A layout at
  its default saves nothing, so a changed default reaches everyone who hasn't arranged their own.
- **Layout is data.** Cells live in `data-x/y/w/h`; the engine turns them into the custom
  properties `--x/--y/--w/--h`. Markup never carries inline styles.
- **Reading order follows the layout.** The DOM is reordered to match (with `moveBefore()`,
  which keeps focus and playing media), so tab order is what the visitor sees.

## Converting a page

A page converts so that a visitor who never touches anything sees the page they know, now
arrangeable. Customizing is opt-in, never the price of the conversion.

- **The default is today's page.** The hero stays as it is, with the board's bar in it.
  Everything below the hero becomes the board: each section or card group a panel, in the same
  order, at about the same widths, the same spacing between them as before (the board's
  `--gutter` matches the page's rhythm). Accents come from the page's existing routing, as
  `data-accent`. A page whose sections floated on its background (no boxes, wide gaps, its own
  layout per window size) converts to a clear, tall board: each section a full-width panel laid
  out inside as it was, its box-shaped blocks panels dressed as their boxes, every tier's cells
  measured from the old page at that tier's size (the Lounge, 2026-10-11; the home page, 2026-10-16, its boxes dressed as they were).
- **Content answers to its panel.** A page's own styles for what goes inside a panel use
  container queries, never viewport media queries.
- **Proof.** Before/after screenshots at desktop and phone width, the host's markup lint and
  board tests passing, and an independent review, before it ships.

## Feel

- **Grab** by the title bar, the grab dots at a panel's top center (they light up when pressed,
  which keeps Chromium's touch adjustment from moving a finger onto a link beside them), a media
  panel's top-left strip, or a block's top band (§ Boards in a panel). The first click within
  400ms of a finger or pen gesture's end, before any new press, is the gesture's (a finger let go
  where it held fires one): nothing under it takes it. A mouse lifts the panel once it moves a few pixels, so a plain click does
  nothing at all. A finger or pen rests there for `--hold` (500ms; the panel swells and glows
  while it charges) before it lifts, so a swipe that starts on a panel still scrolls the page.
- **While moving**, the board lights up as a field of cells, a breathing ghost in the panel's
  accent shows where it will land, and the other panels glide out of the way. Near the top or
  bottom of the screen (the top measured from under any sticky bar, which the page declares as
  `scroll-padding-top` on the root) the page scrolls, faster the closer the pointer gets, and keeps going
  while it rests there, at the same speed on any refresh rate. Escape, or the browser cancelling
  the pointer, puts everything back where it was. One gesture at a time: a second finger waits.
  A frame on the page (an embedded game) is another page, deaf to the gesture: while arranging,
  frames let the pointer through, and a release the page never saw (its capture lost) drops the
  panel where its ghost last stood.
- **Resize** from any edge or corner with a mouse, from one large corner on touch screens
  (thumbs catch thin edges by accident). The edge follows the pointer (scrolling included), the
  ghost shows the whole cells it will take, and it snaps into them on release.
- **Smooth on weak machines.** Panels glide translate-only, which the compositor runs off the
  main thread (only a panel whose size changes animates width and height). The board re-lays
  out at most once a frame, and the DOM reorders only the panels whose place changed. Backdrop
  blur behind panels switches off while arranging, and for the rest of the visit on a machine
  that can't hold 25 fps (over a moving background it has to be redone every frame).
- **Keyboard path for everything.** Arrows on the ⠿ grip (shown only to keyboard focus) move a
  panel one cell, hopping a neighbor; arrows on the corner handle resize and Enter fits; a live
  region announces each change.
- **Native first.** `<details>` for anything that folds, the Popover API for the Add widget
  menu, pointer events with capture for every gesture.
- **Reduced motion.** Panels jump instead of gliding; nothing else changes.

## Aesthetic layer

The layout reads these; a host's theme sets them. Everything visual about a board is one of
these or a host stylesheet on top.

| Knob | What it shapes |
|---|---|
| `--accent` (from `data-accent`) | A panel's border, glow, title, ghost and controls |
| `--cols`, `--row`, `--gutter`, `--min-cols` | Grid density and spacing |
| `--inset` on a panel | How far in from its cells' sides the panel's frame sits, past the gutter (negative sits out): a host lines a panel up with content of its own. A length, registered with `@property` so an `em` is the panel's own (a browser without it, before Safari 16.4 or Firefox 128, frames the ghost off for a font-relative one), or a percentage of its cells' width (a live resize reads it at the starting width); its ghost frames the same spot, and a drag or resize reads from the frame |
| `--board-w` on a board | A page board's width in px (a board in a panel has none), set by board.js as each measure of its defaults starts and kept as the board resizes: a host's `--inset` that should answer to the board rather than the panel's own cells (a card a set width across at its default cells, made wider or narrower with them) is reckoned from it |
| `--field-opacity` | How strongly the cell field shows while arranging |
| `--ghost-fill`, `--ghost-glow` | The landing ghost's fill and glow |
| `--glide`, `--ghost-glide` | How long panels and the ghost glide (ms) |
| `--hold` | How long a finger rests before a panel lifts (ms) |
| `--panel-fill`, `--panel-backdrop` | The panel glass: fill alpha, and a backdrop filter (`blur(5px)`, or `none` over a busy background on weak hardware) |
| `data-surface="clear"` on the board | No glass, frame or label on a meme's slot (no MEDIA / NODE; a glass board's slot keeps its label until Edit), and in browse no grab dots or controls at all (they belong to Edit); in Edit, a faint frame and the controls when a panel is reached for (its handle hovered where pointers hover, or holding keyboard focus: a click's focus leaves nothing behind), a glow when held or carried, every panel's frame while arranging; on touch screens the controls and dots stay faint |
| `--sp-*`, `--r-*`, `--fs-*`, `--font-mono`, `--font-title` | Spacing, radius and type scales |
| Panel surface, snap field, ghost colors | The host's own styles for `.panel`, `.board::before`, `.board-ghost` |

### Shared glass (opt-in)

“Where I hide” is the reference. In `public/css/shared.css`, use `.glass-dock` for smoked glass, hairline, rim and nebula; `.glass-tile` for the backlit interactive face. Both follow the nearest `--accent` (site purple fallback); `--glass-nebula` is an optional raw OKLCH triple for a deliberate wash tint. Add `.glass-lift` for spring lift, glow and press, or `.glass-controls` on a board bar for quiet pills. Size and layout stay with the host; `.is-lean` drops blur and drift, and reduced motion drops animated lift/press. Opt in instead of copying gradients.

### Home showcase follow-up (planned, after Home polish review)

1. **Lounge prototype only.** Keep the Home board panel as a glass teaser with 1–2 lightweight highlights and a real `<a href="/thelounge">Explore →</a>`. Enhance ordinary clicks only outside `data-board-edit`; leave modified clicks and no-JS navigation alone. One native `dialog.showcase` picks up the opening section’s accent. Back/Escape restore focus and the exact page scroll position; “Open full page ↗” links to the standalone page. Chapters use native horizontal snap/swipe, previous/next buttons, arrow keys and the shelf’s thin position rail. Translate vertical mouse-wheel input only over the open chapter track; don’t steal scrolling from chapter controls or embeds. Defer the Lounge Spotify player until open; keep Finance/CoinGecko and Amazonian untouched for this preview. Verify initial network requests, touch, mouse, keyboard and Edit mode.
2. **Privacy.** Home, Finance Hub, Nexus, Lounge and Zephyy’s profile and subpages load `/js/measure.js` after `main.js`. One `.glass-dock` notice tucks away on scroll without consenting. The muted “· Privacy” trigger beside the copyright opens the same controls above the footer (Escape, outside click or ×). The card uses equal safe gutters through 550px and a 23rem desktop cap. Both `.glass-controls` choices keep equal text contrast; only Allow adds a violet tint. Only motion-enabled visitors get the fade and slide. Only Allow loads Google Analytics; GPC overrides it. Board layouts and third-party embeds are independent. No static tags on these nine routes. Leave `public/amazon/` and its existing tags untouched. Errors, redirects and fragments have no consent UI or loader.
3. **Loader, separate review.** Inline SVG on an OKLCH cosmic canvas, no new asset requests or minimum wait. Dismiss once DOM, first board layout and critical fonts are ready, capped at 1.5s. No blocking with scripts off or failed; no pulse under reduced motion. Verify cached, throttled and failed-font loads.
4. **Rollout after Lounge approval.** Adopt the shell one section at a time for Amazonian Spot and Finance. While doing so, remove proven-dead overrides and check `#lounge p`, `.site-card` padding and `display: ruby` against real consumers. Update this spec, test changed behavior, record diff counts and verify a preview per step.

## Roadmap

1. **Inner sections:** groups and folds reorder within a panel and move between panels, with
   the same gestures in list mode. Panels stay the only thing that resizes.
2. **Widget catalog:** widgets that aren't on a page by default are fragments the host serves,
   and Add widget pulls them in with htmx.
3. **Agents drive the board:** one registry of layout actions (show, hide, move, highlight,
   reset) that only ever names known boards and panel ids. A host's agent calls it (Zephyy over
   doshus.net's realtime channel); browser agents get it through WebMCP
   (`document.modelContext.registerTool()`, origin trial in Chrome 149 and Edge 150,
   2026-10-09). AG-UI is the wire format to consider for an event stream.
4. **Theme surface:** today doshus.net's styles read its site tokens directly. When a second
   host adopts the board, the panel surface, field and ghost colors move behind neutral
   `--board-*` tokens each host maps to its own palette.

## Implementations

| Host | Where | Status |
|---|---|---|
| doshus.net | `public/css/board.css` + `public/js/board.js`; first page on it `/nexus` (2026-10-10), the lab copy it was proven on retired; `/financehub` (each slide a board), `/thelounge` and `/` since | Reference implementation, signed off by Doshus 2026-10-09 ("this is the spec to keep improvin on"). Site rollout and theming: `BLUEPRINT.md` § Roadmap. Guarded by `bun run check` (board markup lint) and `bun run test` (`tests/board.cjs`, Chromium). Host deltas: the panel's head, body and foot are its size containers, not the panel, since Chromium 141 drops the layout inside a size container moved with `moveBefore()`; `content-visibility: auto` on panels measured 2026-10-10 on /lab/nexus (about 10–15 ms of style work saved per load, and it clips the resize edges), not taken; measure again on a longer page |
| Aether (OpenClaw mission control) | `projects/aether` in the OpenClaw repo | Planned: the same layout, rebuilt with bun and htmx, with Aether's own look |
