# AGENTS.md — doshusweb

Cross-agent conventions for **doshus.net**. Governs how any coding agent — Claude Code, Zephyy, Codex, Opencode, or any model you bring — works on this codebase. Vanilla HTML/CSS/JS on Firebase Hosting: no frameworks, no build step; `public/` is served as-is. See `DOSHUS.md` for deploy workflow and `BLUEPRINT.md` for architecture/roadmap.

> **Single source of truth.** These are the project rules for every agent, and there is no `CLAUDE.md` (Doshus, 2026-10-10). Claude Code (v2.1.277+) reads this file itself when no `CLAUDE.md` sits in the working directory or above it. Under `~/.openclaw` one does (OpenClaw's own), so on a machine with this repo there, `~/.claude/settings.json` needs `"pluginConfigs": {"cc-plugin-agents-md@builtin": {"options": {"instructionFiles": "claude-md-and-agents-md"}}}` (or `/config` → Project instructions), which loads both and never reads one `AGENTS.md` twice; project settings can't set it (Claude Code docs § AGENTS.md, read 2026-10-10). Gemini CLI reads only `GEMINI.md` unless told otherwise: point it here with `"context": {"fileName": ["AGENTS.md"]}` in its `settings.json` rather than keeping a copy. VS Code needs no file of its own: its Copilot, Codex and Local harnesses read `AGENTS.md` (`chat.useAgentsMdFile`, default on), so a `.github/copilot-instructions.md` would only be a second copy; its own Claude harness reads only `CLAUDE.md` (VS Code docs approved 2026-09-17), so it doesn't get these rules. The one exception is the generated build-standards block below: it comes from the OpenClaw root `AGENTS.md`, which also governs anything done from the OpenClaw house itself (Zephyy's identity, confirming external actions). Everything after that block is doshusweb's own. Deploys, pushes to other repos and anything that leaves the machine still need Doshus's OK.

<!-- canon:build-standards — generated from the OpenClaw root AGENTS.md (the one source); edit it there, never here -->
## How Doshus Wants Things Built

Doshus's standards for everything an agent or operator builds or changes, in every project:
code, config, prompts, hooks, docs and UI. They are the standing bar, not requests. "Rule N"
means the coding manual's list, which
says how to meet them; "BN" means a point of the build bar below.

### The build bar

- **B1. Futureproof.** Build so the next agent, model, machine or data source plugs in without
  rewriting: derive, don't copy (Rule 12). Flag drift on version, model, quota or upstream
  before breaking.
- **B2. Modular.** Each part has one clear job and defined interface to swap or back cleanly
  without touching the rest: _"a generic standard is
  better than a custom ragdolled one."_ Modular is organized: extend the part shaped like
  your change before adding another (Rule 18); splitting one job across many small scripts
  is not modular.
- **B3. Lean and optimized.** _"The meanest and leanest code possible. I believe less code is
  the best code."_ Lean over clever, native features first, fewest moving parts, no
  bloat in code, prose or reports: report the finding, not the scan (Rule 16).
  Optimizing never costs a capability: _"I'm not here to lose functionality but improve
  on it."_
- **B4. One source.** Every fact, rule, helper and template has one home; everything else
  points at it. Where harnesses cannot point, copies are generated from source and checked
  for drift. Hand-kept copies are allowed only when specialized for an agent, harness or
  situation, naming what they fork from.
- **B5. Portable.** It must survive a teleport: _"I don't wanna boot up on another machine with
  nothin workin."_ Nothing machine-specific is baked into code or docs: users, homes, paths,
  ports and hosts come from config or environment, or are derived (Rule 4). Build generic
  enough to share, layering specifics on top.
- **B6. Continuous.** When you learn or land something, update the memory, daily log, doc,
  handoff or board it changes right then, not at the end. Saying you will is not doing it.
- **B7. oklch() colors only.** Every color value: CSS, tokens, inline styles, SVG `fill` and
  `stroke`, generated colors, palettes, design specs, and prompts for any tool that produces colors. No hex,
  rgb/rgba or hsl wherever oklch is available; vendor examples are references, not exceptions.
- **B8. Smart value first.** Multi-path tasks (models, search, scraping, APIs, services) run the
  best free option first, then next best, and paid only as last resort. The order lives in
  routing config, not just prose: docs saying free-first over paid configs are how searches
  ran paid for months.
- **B9. Symmetric.** _"Having similar things built symmetrically... keeps operations clean and
  smoov"_ (2026-10-18). Like parts (agents, crew backends, gateways, crons, checkers) share
  one shape and capabilities; choose per use when each is on. Differences must be justified
  beside them or fixed at boundaries (sandbox, hook, config), not by withholding tools.

### How the work gets done

- **Surface materially better paths before building.** Say why they win; leave taste calls
  to Doshus.
- **Ask when you don't know or aren't confident.** _"Guessing does none of us any good."_ A
  question costs one message; a wrong guess costs the build and his trust. Number questions,
  put recommended answers under each, and word so "yes" accepts; questions depending on open
  ones wait.
- **Verify, don't assert** (Rule 2). Run the narrowest real check and quote its output; if none can
  run, say why and give Doshus the command. A check that ran is not a check that found anything
  (Rule 15); one that could not look reports UNKNOWN, never clean. Size checks to the blast
  radius: no unrequested repo sweeps for local edits; wider audits only when real dependencies or
  Doshus call for it.
- **A fix is proven when you have watched it fix the case.** _"How you gonna claim it's the
  fix if ya haven't seen it fix the issue yet?"_ (2026-11-06). Run reported cases through real
  entry points before and after, including unrun served configs; tests on mocked layers are
  supporting evidence, not proof. Data changes must prove prior written data still loads. Before
  you fix a fault that comes and goes, set its wait by Rule 21; it is fixed once that trial passes.
- **Read anything public as a stranger before it goes out.** _"No one is just gonna know what
  you're talking about. Especially if it happened in this house"_ (2026-11-06). PRs, comments,
  issues or posts that outsiders will read must say what is reported, whose work it is and
  where to see it, link every branch, PR, issue or post they build on, and explain house names.
  Have a fresh, no-context reader check them first.
- **Gold-star it before moving on.** Research it and think it through, then finish: the
  checks pass, the cleanup is done, the note is filed. Only then start the next thing.
- **Read the manual before you touch a part of the system.** Each part has a page: find it by name and config keys and read before changing; a part
  with no page gets one in the same change.
- **Latest and greatest, done properly.** Prefer the maintained successor and the native
  feature over a superseded or hand-rolled one.
- **Build to the domain's published standard.** Where a spec or vendor guide exists (MCP,
  skills, hooks, APIs), mirror it and build to it;
  our domain page holds only deltas with reasons.
- **Track what you install.** A new tool, CLI or package gets a tooling inventory line
  and a manual the same session, or it rots unseen.
- **Read the changelog of every update you come across.** _"They're new updates for a
  reason. We gotta eat em up"_ (Doshus, 2026-10-16). Spotting, installing, or running a new
  version of anything (platform, CLI, package, model): read shipped changelogs or tag notes
  (never summaries) for native replacements of hand-rolled tools, default-ON changes, and new
  capabilities. Tell Doshus what is new; each worthy item becomes a board card.
- **Call out mess when you see it:** duplication, stale docs, dead files, and builds kept
  only because redoing them is work. Don't route around it.
- **Answer every part.** Keep every field he asked for and never drop one for brevity.
- **What came out different is told first.** A part left out, a smaller check than asked, a swap,
  another way than agreed, or two instructions that clash and which one you followed: the reply
  opens with it and why. "Done" and "green" mean exactly as asked. _"dont need that silent
  malicious noncompliance"_ (2026-12-31).
- **A true "can't" closes one route, never the job.** _"you shouldn't say you can't and find the
  most efficient possible route"_ (2026-12-23). Rank the other routes to the same result, best to
  worst by efficiency, and work down the ones you may take on your own until one gets there. The
  rest are his call, so "out of routes" means he gets that ranked list, with what each one needs:
  his OK, a login, his hands, a shared quota. A way past a block set on purpose, or a swap for a
  tool or person he named, goes on the list, never around him.
- **Agents get capabilities, not caution.** If the house has a way to do a job (script, tool,
  CLI), the agent uses it. A gate or "do not" an operator invents goes to Doshus as a proposal,
  never into an agent's files as a rule: _"I don't need or want such baby
  restrictions on my agents"_ (2026-10-11). The Safety Boundaries below still hold.
- **Two sets of eyes, preferably two models.** Every change gets an independent review by a
  reviewer following the reviewing standard.
  Use a different model where a free lane is available; every finding is fixed or answered. A reviewer
  he names is part of done, and commands Doshus runs as root are reviewed before he gets them. Someone
  who didn't write it walks a plan of live steps before use, and a recovery plan before the bad day
  (Rule 19). Short on review
  quota, routine work lands review owed;
  sharp edges wait. Timing and verdicts: Rule 7 § E.

**The messy trail** is the failure to guard against: scratch files left behind, run-once
scripts in the script store (Rule 18), unfiled notes, unmoved board cards, unrecorded
decisions. Leave it clean and organized; before stopping, ask what you left behind.
<!-- /canon -->

## Hard rules

- **oklch only** (B7) — here black is `oklch(var(--space-oled))`, white is `oklch(var(--star-white))`.
- **Use the token system** in `public/css/shared.css`:
  - Tier 1 primitives hold raw `L C H` triples (e.g. `--brand-purple: 55% 0.28 290`) — always consumed as `oklch(var(--token))` or `oklch(var(--token) / alpha)`.
  - Tier 2 semantic tokens: `--accent-finance`, `--accent-crypto`, `--accent-taxes`, `--accent-invest`, `--accent-networth`, `--accent-lounge`, `--accent-amzn`, `--accent-myth`, `--accent-discord`. `--text-main` / `--text-muted` are **full colors** — use as `var(--text-muted)`, never re-wrapped in `oklch()`.
- **Accent routing pattern** for per-section theming: one custom property set per scope, shared rules consume it. Existing examples: `--sec` (finance.css), `--node-accent` (nexus.css), `--pill-accent` (home.css), `--swap-accent` (printmon swapbtn.css — per-theme-page button, `--pm-hue1` fallback themes generated pages). Extend this pattern; don't copy-paste per-section rule blocks.
- **CSP is strict, and stays that way** (Doshus's standard for every agent; A+ 110 on Observatory, 2026-09-26). No `'unsafe-*'`, wildcard or bare-scheme sources unless absolutely necessary; the standing exceptions are named in `CSP_EXCEPTIONS` in `scripts/check.js` (`style-src 'unsafe-inline'` because the widgets need it, already tested). Inline scripts get a hash via `csp:hashes`, never a looser policy; no inline `on*=` handlers or `javascript:` URLs: the browser refuses them, so they are dead code. Adding any external fetch/iframe/script requires updating the CSP headers in `firebase.json` — in **both** hosting targets (`main` and `zephyy`). Scope to the tightest path that works (e.g. `https://discord.com/widget`, not `https://discord.com`).
- Fonts are self-hosted woff2 in `public/assets/fonts/` — no Google Fonts requests. Each face is named once, as a `--font-*` token in `shared.css` (body, button, h1, h3, hero, title, accent, card, mono, panel); everything else uses the token, so trying a new font is one line. The one exception, commented: the Printmon dock (`zephyy-orb-dock.css`) uses Amazon Ember, the internal site's font, which can't be hosted here.
- **The board is the page layout** (Doshus, 2026-10-10: "new standard like oklch"). New pages and sections, and any page being reworked, are a board of panels per `UI-SPEC.md` on `board.css` + `board.js`; no new bespoke card grids. Pages convert in the order of `BLUEPRINT.md` § Board rollout; until a page's turn, build its new content panel-shaped (one self-contained block: head, body, foot) so converting it is a wrap, not a rewrite.

## Layout

| Path | What |
|---|---|
| `public/*.html` + `css/` + `js/` | Main site (home, financehub, thelounge, nexus, zephyy) |
| `public/css/shared.css` | Tokens, fonts, cosmic background, shared components |
| `public/js/main.js` | Global: WebGL sky (the drifting nebula, then the star field; colors are the `--nebula-*` and `--star-*` tokens) + shooting stars, meme loader, collapsibles, sticky footer |
| `public/css/board.css` + `public/js/board.js` | The board engine (`UI-SPEC.md`); on `/nexus` (the first), `/financehub`, `/thelounge` and `/` |
| `public/zephyy/` | Zephyy profile subpages |
| `public/amazon/` | Printmon + work tools — hands off unless Doshus says so (Doshus, 2026-10-10); he hand-syncs it to an internal host (`AMZN-INTERNAL-SYNC.md`). The commit hook refuses a commit that changes it (`scripts/amazon-untouched.js`); one he named the folder for runs as `DOSHUSWEB_ALLOW_AMAZON=1 git commit …` |
| `public/assets/memes/` | Meme pool; regen index with `bun run memes`; shrink new ones with `bun run memes:convert` (quality-gated, report first); each within its budget (`scripts/lib/meme-budget.js`, held by `bun run check`) |
| `firebase.json` | Hosting config + CSP/security headers (two targets) |
| `scripts/` | Repo tooling, run through bun (`bun run <name>`): `check`, `csp:hashes`, `memes`, `memes:convert`, `sync:zephyy` (re-stamp the Zephyy subpages after editing `public/zephyy.html`) |

## Conventions

- **One style for the agent-written files** (Doshus, 2026-12-22): Zephyy's stylesheets and scripts, `scripts/` and `tests/`. Run `bun fmt <file>` after editing one; the `[fmt]` table in `bunfig.toml` names the set and the settings. Doshus's own scripts and styles and every page stay as he lays them out.
- **Two kinds of code, two bars** (Doshus, 2026-09-26). Zephyy's surface is agent-written — `zephyy.html`, `public/zephyy/`, `public/css/zephyy-*.css`, `public/js/zephyy-*.js` — and agents may clean it up without line-by-line review. Everything else is Doshus's hand-crafted code: recommend improvements freely, but show him the smallest diff and get his approval before it is committed. On both, fewer lines for the same behavior wins: skipping review is not skipping the bar.
- **Zephyy's surface rides the site; it doesn't fork it** (Doshus, 2026-10-10). Her pages use the same sky (`main.js`), tokens, `haptic()` and shared components as his, and add only what is hers: chat, realtime status, her glyph. Extend the `zephyy-*` file shaped like the change (one script per job, `zephyy.css` as the base under per-page sheets) instead of adding a file, and never copy a shared rule or helper into her sheets.
- **Grep before you write.** Before adding a new function, CSS token, util, or component, search `public/` for one that already does the job (`grep -rn "formatDate\|--accent-" public/`) — reuse or extend it, never spawn a parallel. A second date-helper or a duplicate token is a bug. This site's token + accent-routing system exists to be *extended*, not copy-pasted.
- JS is vanilla: guard for missing DOM elements (scripts are shared across pages), build user-facing strings with `createElement`/`textContent` (not innerHTML), keep console quiet in production paths.
- **No `?v=` cache-busters** on css/js references (Doshus's call 2026-07-16). css/js are served `Cache-Control: no-cache` (2026-10-10): browsers revalidate each load and get a 304 when nothing changed, so a change shows on the next load. A script whose new version can't run beside an old cached copy of another still gets a new file name in that deploy. Everything under `/assets/` (fonts, images, memes, vendored video.js) is `immutable` for a year, its rule after the css/js one in `firebase.json` so it wins: change one of those by giving it a new name (`memes:convert` re-encoding a meme in place is the exception: a visitor still holding the old copy holds the same meme). The one file there rebuilt in place, `assets/memes/meme-list.json` (`bun run memes`), gets `no-cache` from a rule after that, so a new meme reaches returning visitors.
- Respect `prefers-reduced-motion` for any new animation (CSS override exists in shared.css; JS checks `prefersReducedMotion` in main.js).
- Random meme containers: any `.random-meme-fixed` div (a media panel's slot) gets auto-filled by main.js from `meme-list.json`.
- Pictures in markup carry their file's `width` and `height` (its pixel size; the browser holds that shape before the file arrives), and `loading="lazy"` unless they're in the first screen. CSS that sets an image's width sets `height: auto` with it, or the `height` attribute becomes its height. `bun run check` flags an `<img>` without them (Doshus, 2026-10-17).

## Verify before committing

```bash
bun run check                                  # read-only; exits 1 on any failure
bun run test                                   # chat client, the chat in three engines, the board engine (Playwright; once per machine: bun run browsers)
bun run serve                                  # eyeball locally: public/ at Firebase's addresses (clean URLs, redirects, 404.html)
```

`bun run check` (`scripts/check.js`) runs: JS syntax (every `.js`/`.cjs`), `bun lint` on our own scripts (rules in `bunfig.toml`, where a name one script defines for the others is listed; Printmon and `vendor/` left out; UNKNOWN on a Bun before 1.5), every JSON file parses, CSS brace balance (browsers won't error on a missed `}`; it silently eats rules), oklch-only on `public/` CSS, HTML `<style>`/`style=`/color attributes, JS color strings and SVGs (Printmon and `vendor/` exempt; pre-lint SVGs are a baseline list that only shrinks), the CSP staying strict (no unsafe/wildcard sources outside `CSP_EXCEPTIONS`, no inline handlers or `javascript:` URLs outside Printmon), and drift: `csp:hashes` and `sync:zephyy` in `--check` mode must find nothing to change. A FAIL on drift means run that generator and commit the result. It also checks every board's markup (board names unique across the site, panel ids unique, cells inside the grid, no overlapping defaults), that a page with a Printmon orb dock links its sheet, that every picture in a page's markup carries its width and height, that a script from another site pinned to a version carries its integrity hash, that every meme is within its budget (`scripts/lib/meme-budget.js`; the heavy ones from before it are a baseline list that only shrinks, each held to the size it had), and that `public/.well-known/security.txt` is current (a Contact URI, one Expires between 30 days and a year out, its Canonical address): it goes red 30 days before the file expires. Every deploy runs it first (firebase.json's `predeploy`, preview channels included): a FAIL stops the deploy. Then `scripts/live-guard.js` reads the live release's file list (Hosting REST API, the token `firebase deploy` just refreshed) and stops a release that drops a live file git never deleted, since a deploy replaces the whole tree (2026-10-24, the Chiikawa theme); `DOSHUSWEB_ALLOW_DROP=<live paths>` names an intended removal, `*` deploys blind. `bun run test` drives the board in Chromium, each case a bug a review found there or a promise `UI-SPEC.md` makes; a board change lands with its case.

Deploys are manual and preview-first — never auto-deploy (see DOSHUS.md).
Exception (Doshus, 2026-11-08): Monthly Profile + Backup may deploy unattended to the expiring `monthly-audit-preview` Firebase preview channel only (`--expires 7d`), never live; Doshus promotes manually.

## Session handoffs

Read the newest file in `handoff/` before starting work. Every session that changes files
appends one entry to `handoff/YYYY-MM-DD.md` (today's date; create it if you're first),
dated and stamped on the house clock, MST (America/Phoenix, no daylight saving; OpenClaw pins
it in `scripts/lib/localtime.py`), never UTC: `TZ=America/Phoenix date '+%F %H:%M'` gives both.
Claude Code gets that clock by default here from `.claude/settings.json`. Entries are
chronological and tagged with who did the work — `[claude]`, `[codex]`, `[zephyy]`,
`[agy]`, `[gemini]`, `[doshus]` — not merely which model ran it:

```markdown
## [21:40] [claude] Seasonal star palette
- **Changed:** public/js/main.js, public/css/shared.css
- **What/why:** stars engine picks a seasonal oklch palette from the date
- **Verified:** node --check OK; eyeballed all four seasons via a date override on :8080
- **NOT verified:** Safari; prefers-reduced-motion path; never deployed to a preview channel
- **Open:** none
```

All five fields are required. **`NOT verified:` is the point**: name the slices you did not
exercise ("never opened on mobile"), not a hedge ("may need more testing"). `none` means the
change has no untested surface, not that you ran out of time. A claim of scope in
`What/why` must be reachable from what `Verified:` covers. *(Forked from the OpenClaw root
AGENTS.md § Session Handoff Log, cut to what this repo needs.)*
