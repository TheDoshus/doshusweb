# DOSHUS.md — doshusweb

doshus.net. Your public site — vanilla HTML/CSS/JS, Firebase Hosting.

---

## What It Is

Your creative canvas. Made by hand, no frameworks. Animations, custom fonts, interactive widgets. The Zephyy profile lives here at `/zephyy`.

## Key Files

| File | What |
|---|---|
| `AGENTS.md` | Rules for every coding agent (Claude, Gemini, Codex, Zephyy); Claude Code and VS Code read it directly. Under `~/.openclaw`, Claude Code needs the user setting in its first paragraph |
| `BLUEPRINT.md` | Site architecture and roadmap |
| `UI-SPEC.md` | The board layout: panels visitors move, resize and hide, fluid on every screen. Layout and feel only, so it ports (Aether next); the site's look and rollout live in `BLUEPRINT.md`. First page on it: `/nexus` |
| `AMZN-INTERNAL-SYNC.md` | Printmon changes waiting to be mirrored to the Amazon-internal copy |
| `scripts/generate-meme-list.js` | `bun run memes` — rebuilds `public/assets/memes/meme-list.json` after adding memes |
| `scripts/convert-memes.js` | `bun run memes:convert` — re-encodes memes that aren't WebM/WebP yet, and any WebM over its budget (`scripts/lib/meme-budget.js`, which `bun run check` holds every meme to), keeping a file only if it's smaller *and* passes the quality bar (VMAF ≥ 90 video, SSIM ≥ 0.97 images) *and*, for a video over budget, lands under it; report first, `--apply` to swap |
| `scripts/sync-zephyy-{nav,orb,crew}.js` | `bun run sync:zephyy` — re-stamps the Zephyy subpages' nav bar (from the list in `sync-zephyy-nav.js`), the chat orb (from `public/zephyy.html`) and the crew facts (from `data/crew-facts.json`) |
| `firebase.json` | Firebase Hosting config + CSP/security headers |
| `database.rules.json` | Firebase RTDB security rules |
| `scripts/check.js` | `bun run check` — every pre-commit check, read-only (see AGENTS.md § Verify) |
| `tests/` | `bun run test` — the chat client's wiring, the chat in Chromium, Safari's engine and Firefox, then the board engine in Chromium (Playwright; once per machine and after its updates: `bun run browsers`) |
| `tests/profile.cjs` | `bun run test:profile [base URL] [route]` — profile routes, fragments, no-JS fallback and HTMX swaps at desktop/mobile widths; defaults to the local server. `PROFILE_BASE_URL` / `PROFILE_ROUTE` also work; a URL ending in `/zephyy` focuses the full profile checks. Readiness has a 15-second deadline for fonts, finite animations and three consecutive stable frames; transient network codes on any request retry the whole page check once and print `RETRY`. Exit 0 = all checks passed; exit 1 = any non-network FAIL (no retry); exit 2 = network-only UNKNOWN after one retry, report UNKNOWN and skip edits. FAIL takes precedence over UNKNOWN; the summary counts both. |
| `scripts/update-csp-hashes.js` | Recomputes CSP hashes for inline scripts (`bun run csp:hashes`) |

## Key Folders

| Path | What |
|---|---|
| `public/` | All site files — HTML, CSS, JS, images, fonts |
| `public/zephyy/` | Zephyy profile page assets |
| `public/amazon/` | Printmon gallery and related pages |
| `public/assets/` | Shared assets (fonts, images, icons) |

## Quick Reference

- **Hosting:** Firebase Hosting, branch `main`
- **Deploy:** `firebase deploy --only hosting` (no auto-deploy). It runs `bun run check` first (firebase.json's `predeploy`) and stops on a FAIL, then `scripts/live-guard.js`, which stops a release that would drop a file live serves and git never deleted (a Firebase Studio deploy's, say); `DOSHUSWEB_ALLOW_DROP=<live paths>` names an intended removal
- **Dev:** `bun run serve` (scripts/serve.js: Firebase's clean URLs, redirects and 404 page, so links work as they will live)
- **RTDB:** `doshusweb-default-rtdb.firebaseio.com` — feedback, chat orb, Zephyy daily thoughts

For workspace layout and Zephyy's files: `~/.openclaw/workspace/DOSHUS.md`

## Security / CSP Playbook

**`Content-Security-Policy`** is strict: script-src has no `unsafe-inline`/`unsafe-eval`; inline scripts run via sha256 hashes only.

**Grades (2026-09-26):** MDN Observatory **A+ 110** (11/12 tests; was 105 on 07-10), securityheaders.com **A+** (all six headers green; XFO satisfied by `frame-ancestors`). The one failed Observatory test is SRI (−5): `gtag/js` and the CoinGecko widget load without `integrity`, and both are unversioned vendor URLs whose content changes under you, so pinning a hash would break them the day the vendor ships. The Firebase SDKs are pinned and carry SRI.

**`style-src 'unsafe-inline'` stays** (Doshus, tested with Claude: the embedded widgets break without it; Observatory scores it 0, not a penalty). Don't retry it.

**Testing a stricter policy later:** temporarily add a `Content-Security-Policy-Report-Only` header with the candidate policy to firebase.json's hosting headers, browse with DevTools open (`[Report Only]` lines = would-be blocks; ignore ones from `content.js` — that's browser extensions), promote when quiet, remove the RO header.

**Edited an inline `<script>`?** → `bun run csp:hashes` (rewrites the hash tokens in firebase.json; idempotent, good predeploy habit).

**RTDB rules:** edit `database.rules.json` → `firebase deploy --only database`. Repo is source of truth, console Rules tab is the mirror. `bun run deploy` does NOT push rules.

**Work links:** Amazonian Spot pills + work email live in RTDB `/config/worklinks`, not the repo. Edit in the Firebase console — live instantly, no deploy. Node missing/unreachable → section degrades gracefully (no pills, toggle hidden, email blurred).

**Quarantine:** `public/amazon/**` keeps its own loose CSP — excluded from the strict policy and the hash scan.

**security.txt:** `public/.well-known/security.txt` (RFC 9116) tells researchers how to reach you: doshusbizz@gmail.com first, a Discord DM second (doshus.net has no mailbox, so no `security@` address). `/security.txt` redirects to it (firebase.json). Its `Expires` must be renewed yearly: `bun run check` goes red 30 days before it lapses, and since every deploy runs the check, deploys stop from then until it's renewed. Set the new date under a year ahead, then deploy. Firebase's `**/.*` ignore drops only dot-named files, so a file inside a dot-named folder such as `.well-known/` still deploys (firebase-tools 15.31's lister, checked 2026-10-17). After a deploy, `curl -I https://doshus.net/.well-known/security.txt` should answer 200 `text/plain`.

**Deferred security work (don't lose these):**
- **Chatorb follow-through** — abuse admission, retention, processing health and browser/action verification remain in the backend contract below.

## Chatorb

The live client uses private `zephyy/chat/ownedSessions` with anonymous-auth owners.
`database.rules.json` rejects priority metadata on client-writable nodes and requires
admin claims for non-chat writes. Keep matching client, rules and backend revisions
in the normal main branches before deploying; deploying an older branch can undo
these protections. The backend contract and remaining work live in
`~/.openclaw/scripts/bridges/orb/README.md`.

Run these from this repository:

```bash
bun run test
firebase emulators:exec --only database --project doshusweb "python3 tests/rules-emulator.py"
```

In a cloud session, prefix the emulator run with `env -u HTTPS_PROXY -u https_proxy`: firebase-tools sends even its localhost calls through `HTTPS_PROXY` and ignores `NO_PROXY` (`lib/apiv2.js`, 15.31.0), and the sandbox proxy refuses them. The environment setup script pre-downloads the emulator so that run needs no network.

The client VM checks wiring; the real local emulator checks ownership, validation,
priority metadata and atomic writes. Neither proves production token verification,
browser CSP or persisted anonymous identity. The backend uses an administrative
Firebase credential: its assistant replies and journal writes depend on rules bypass.
A scoped credential migration requires a matching backend/rules design.

## Quick Commands for You

```bash
# Run a local dev server: public/ at Firebase's addresses (/thelounge, not thelounge.html), as Firebase Studio's preview runs it
cd ~/.openclaw/projects/doshusweb && bun run serve
# Then open http://localhost:8080 (a plain static server 404s the clean links)

# Check what's changed in public/
ls -lt ~/.openclaw/projects/doshusweb/public/ | head -15

# Run every pre-commit check (syntax, JSON, CSS braces, oklch, CSP-hash + stamp drift)
cd ~/.openclaw/projects/doshusweb && bun run check

# Check RTDB rules
cat ~/.openclaw/projects/doshusweb/database.rules.json

# Preview channel FIRST (rule: previews before production deploys)
cd ~/.openclaw/projects/doshusweb && firebase hosting:channel:deploy preview

# Deploy to production (manual only — no auto-deploy)
cd ~/.openclaw/projects/doshusweb && bun run deploy

# Regenerate the meme list after dropping new memes in assets/memes/
cd ~/.openclaw/projects/doshusweb && bun run memes

# Shrink memes into WebM/WebP without losing quality: report first, then swap the winners in. A meme over budget fails
# bun run check; the heavy ones from before the budget are listed in check.js (MEME_BASELINE) until they're shrunk
# (needs ffmpeg with libvmaf; Firebase Studio gets it from .idx/dev.nix after a rebuild)
cd ~/.openclaw/projects/doshusweb && bun run memes:convert
cd ~/.openclaw/projects/doshusweb && bun run memes:convert --apply

# Re-stamp the Zephyy subpages (nav bar + chat orb) after editing public/zephyy.html
cd ~/.openclaw/projects/doshusweb && bun run sync:zephyy

# Resync CSP hashes after editing any inline <script> in public/*.html
cd ~/.openclaw/projects/doshusweb && bun run csp:hashes

# See the live site (WSL2 → opens in Windows browser)
explorer.exe "https://doshus.net"
```

---

**This file lives at `~/.openclaw/projects/doshusweb/DOSHUS.md`.**
