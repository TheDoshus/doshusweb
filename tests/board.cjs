#!/usr/bin/env node
// The board engine (UI-SPEC.md, public/js/board.js) in a real browser, on /nexus (a few cases on
// /financehub and /thelounge) served from public/. Every case here is a bug a review found or a promise the spec makes.
// Run: bun run test. Once per machine: bun run browsers. PW_CHROMIUM=<path to a
// chrome binary> runs another Chromium build instead of Playwright's own. It runs the full build,
// not the headless shell Playwright launches by default: the shell keeps a cross-site frame in its
// page's process, so the Sandspiel frame never takes the pointer away as it does in a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { chromium, devices } = require('playwright');
const { CHROMIUM: LAUNCH } = require('./engine.cjs');
const { serve } = require('../scripts/serve.js'); // public/ at the addresses Firebase gives it

const PAGE = '/nexus.html';
const WIDE = { viewport: { width: 1440, height: 900 } };
const FOLD = { viewport: { width: 901, height: 1000 }, isMobile: true, hasTouch: true }; // a Galaxy Z Fold7 opened
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const SMALL = { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// shared.css's reduced motion still transitions every property for a frame: wait out two frames
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// Wait out a node's transitions (its subtree's too), not a frame count (a busy machine starts them
// late); a cancelled one counts as done, and an endless one can't hang the suite past 2s
const settled = (handle, subtree = true) =>
    handle.evaluate(
        (n, subtree) => Promise.race([Promise.allSettled(n.getAnimations({ subtree }).map((a) => a.finished)), new Promise((r) => setTimeout(r, 2000))]),
        subtree,
    );

// A browser whose contexts start in Edit mode (data-board-edit on <html> from the first paint, as board.js reads
// it) unless a case passes browse: true to newContext: the page as a first visit shows it
function inEdit(browser) {
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async ({ browse, ...opts } = {}) => {
        const ctx = await newContext(opts);
        if (!browse)
            await ctx.addInitScript(() => {
                // an init script can run before <html> exists
                const on = () => document.documentElement.setAttribute('data-board-edit', '');
                if (document.documentElement) on();
                else
                    new MutationObserver((_, o) => {
                        if (document.documentElement) {
                            on();
                            o.disconnect();
                        }
                    }).observe(document, { childList: true });
            });
        return ctx;
    };
    return browser;
}

let base;
// Cases arrange boards, so contexts start in Edit (inEdit); browse: true opens the page as a first visit shows it
async function open(browser, opts = WIDE, { init, motion = 'reduce', delayBoard, path = PAGE, route, browse = false } = {}) {
    const ctx = await browser.newContext({ ...opts, reducedMotion: motion, browse });
    if (init) await ctx.addInitScript(init);
    await ctx.route(
        (url) => !url.href.startsWith(base),
        (r) => r.abort(),
    ); // nothing leaves the machine
    if (route) await ctx.route(...route); // a page or a reply made for the case: [url, handler]
    if (delayBoard)
        await ctx.route('**/js/board.js', async (r) => {
            await sleep(delayBoard);
            r.continue();
        });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base + path, { waitUntil: 'load' });
    // Web fonts change what a panel measures; board.js measures its defaults again once they're in
    await page.evaluate(() => document.fonts.ready);
    await sleep(600);
    return { ctx, page, errors };
}
// In the page: a panel's cells, a tier's save, and the moves its DOM sees
const cells = (page, id) =>
    page.evaluate((id) => {
        const s = document.getElementById(id).style;
        return ['x', 'y', 'w', 'h'].map((k) => +s.getPropertyValue('--' + k));
    }, id);
const saved = (page, tier = '') => page.evaluate((k) => localStorage.getItem('board:nexus' + k), tier && ':' + tier);
const arranging = (page) => page.evaluate(() => document.querySelector('.board').classList.contains('is-arranging'));
const countMoves = () => {
    window.__moves = 0;
    for (const m of ['moveBefore', 'insertBefore']) {
        const f = Element.prototype[m];
        if (f)
            Element.prototype[m] = function (...a) {
                if (this.matches?.('.board')) window.__moves++;
                return f.apply(this, a);
            };
    }
};
// Once every board's cells and height have held still for 400ms (longer than the engine's 150ms waits for a
// resize to rest, so a measure still due resets it) and for four looks a frame apart, since a busy machine draws
// few in that time and the engine hears of a resize in one; 10s without that fails
const steady = async (page) => {
    for (let last = '', held = 0, since = Date.now(), end = Date.now() + 10000; Date.now() < end; await sleep(100)) {
        const now = await page.evaluate(async () => {
            await new Promise(requestAnimationFrame);
            return [...document.querySelectorAll('.board')]
                .map((b) => `${b.offsetHeight}:${[...b.querySelectorAll(':scope > .panel')].map((p) => p.style.cssText).join()}`)
                .join('|');
        });
        if (now !== last) [last, held, since] = [now, 0, Date.now()];
        else if (++held >= 4 && Date.now() - since >= 400) return;
    }
    throw new Error('the boards never held still for 400ms and four looks within 10s');
};
// Look until it says what it should four times in a row, for 5s: what comes in its own time takes longer on a busy machine.
// After that the first look that is wrong comes back
const becomes = async (look, want) => {
    for (let held = 0, end = Date.now() + 5000; ; await sleep(50)) {
        const got = await look();
        held = isDeepStrictEqual(got, want) ? held + 1 : 0;
        if (held === 4 || (!held && Date.now() > end)) return got;
    }
};
const center = async (page, id) => {
    await page.evaluate((id) => document.getElementById(id).scrollIntoView({ block: 'center', behavior: 'instant' }), id);
    await sleep(150);
};
// Made shorter than what it holds by the keyboard, as a visitor would, so its body scrolls inside
// (Nexus's Dev Core, marked data-tall, is as tall as its content by default)
const squeeze = async (page, id, n = 10) => {
    await page.focus(`#${id} > .panel-edge[data-dir="se"]`);
    for (let i = 0; i < n; i++) await page.keyboard.press('ArrowUp');
    await sleep(300);
};
async function drag(page, sel, dx, dy, { hold, before } = {}) {
    const box = await page.locator(sel).boundingBox();
    const x = box.x + box.width / 2,
        y = box.y + Math.min(box.height / 2, 20);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 6, y + 6);
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    if (before) await before();
    if (hold) await sleep(hold);
    await page.mouse.up();
    await sleep(200);
}

const TESTS = {
    async 'a plain click arranges nothing'(browser) {
        const { page, errors } = await open(browser, WIDE, { init: countMoves });
        await center(page, 'mobile');
        await page.evaluate(() => {
            window.__moves = 0;
        });
        await page.click('#mobile .panel-head h2');
        assert.equal(await arranging(page), false);
        assert.equal(await saved(page), null);
        assert.equal(await page.evaluate(() => window.__moves), 0);
        return errors;
    },
    async 'a drag moves a panel and saves; Escape puts it back'(browser) {
        const { page, errors } = await open(browser);
        await center(page, 'stack');
        const before = await cells(page, 'stack');
        await drag(page, '#stack .panel-head', 200, 0);
        const moved = await cells(page, 'stack');
        assert.ok(moved[0] > before[0], `moved right: ${before} -> ${moved}`);
        assert.ok(JSON.parse(await saved(page)).items.some((i) => i.id === 'stack' && i.x === moved[0]));
        await drag(page, '#stack .panel-head', -200, 0, { before: () => page.keyboard.press('Escape') });
        assert.deepEqual(await cells(page, 'stack'), moved);
        return errors;
    },
    async 'a drop after autoscrolling keeps the page where it is'(browser) {
        const { page, errors } = await open(browser);
        await page.evaluate(() => {
            const p = document.getElementById('mobile');
            scrollTo({ top: p.getBoundingClientRect().top + scrollY - 300, behavior: 'instant' });
        });
        await sleep(200);
        const h = await page.locator('#mobile .panel-head').boundingBox();
        await page.mouse.move(h.x + 120, h.y + 20);
        await page.mouse.down();
        await page.mouse.move(h.x + 130, h.y + 60);
        await page.mouse.move(h.x + 130, 890, { steps: 5 }); // the bottom edge
        await sleep(1500);
        const during = await page.evaluate(() => scrollY);
        await page.mouse.up();
        await sleep(300);
        const after = await page.evaluate(() => scrollY);
        assert.ok(during > 0 && after >= during - 50, `scrollY ${during} -> ${after}`);
        return errors;
    },
    async 'autoscroll runs while the pointer rests at the edge'(browser) {
        const { page, errors } = await open(browser);
        await page.evaluate(() => {
            const h = document.querySelector('#dev-core .panel-head').getBoundingClientRect();
            scrollBy({ top: h.top - 20, behavior: 'instant' });
        });
        await sleep(200);
        const h = await page.locator('#dev-core .panel-head').boundingBox();
        const y0 = await page.evaluate(() => scrollY);
        await page.mouse.move(h.x + 60, h.y + 10);
        await page.mouse.down();
        await page.mouse.move(h.x + 60, h.y + 5); // starts the drag at the top edge, then rests
        const t0 = Date.now();
        let moved = 0;
        while (moved <= 100 && Date.now() - t0 < 3000) {
            await sleep(100);
            moved = y0 - (await page.evaluate(() => scrollY));
        }
        // The pace over five frames once it's running: the nearer the edge the faster, 1.2 px/ms at most, and the page counts 50 ms
        // a frame at most, so a busy machine scrolls slower. By time, so nowhere near a pixel a frame; one step (60px) more is in
        // how these frames are taken
        const [way, paid, left] = await page.evaluate(async () => {
            const frame = () => new Promise((r) => requestAnimationFrame((now) => r([scrollY, now])));
            const seen = [await frame()];
            while (seen.length < 6) seen.push(await frame());
            const paid = seen.slice(1).reduce((ms, [, now], i) => ms + Math.min(now - seen[i][1], 50), 0);
            return [seen[0][0] - seen[5][0], paid, seen[5][0]];
        });
        await page.mouse.up();
        assert.ok(left > 0, 'reached the top while timing the pace');
        assert.ok(moved > 100, `scrolled only ${moved}px up in 3s of resting`);
        assert.ok(way > 0.15 * paid && way <= 1.2 * paid + 60, `${way} px in five frames worth ${paid} ms`);
        return errors;
    },
    async 'two fingers run one gesture'(browser) {
        const { ctx, page, errors } = await open(browser, { viewport: { width: 1300, height: 900 }, hasTouch: true });
        await center(page, 'stack');
        const cdp = await ctx.newCDPSession(page);
        const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([id, x, y]) => ({ id, x, y })) });
        const a = await page.locator('#stack .panel-head').boundingBox(),
            b = await page.locator('#signals .panel-head').boundingBox();
        const stack = await cells(page, 'stack');
        const A = [1, a.x + 100, a.y + 20],
            B = [2, b.x + 100, b.y + 20];
        await touch('touchStart', [A]);
        await sleep(100);
        await touch('touchStart', [A, B]);
        await sleep(700);
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.is-dragging')].map((p) => p.id)), ['stack']);
        await touch('touchMove', [
            [1, A[1] + 160, A[2]],
            [2, B[1] - 60, B[2]],
        ]);
        await sleep(100);
        await touch('touchMove', [[1, A[1] + 160, A[2]]]);
        await sleep(200); // finger 2 lifts: it's no longer listed
        assert.equal(await arranging(page), true, 'lifting the second finger ends nothing');
        await touch('touchEnd', []);
        await sleep(300);
        assert.ok((await cells(page, 'stack'))[0] > stack[0], "the first finger's move lands");
        assert.equal(await arranging(page), false);
        return errors;
    },
    async 'a cancelled pointer puts the panel back'(browser) {
        const { ctx, page, errors } = await open(browser, { viewport: { width: 1300, height: 900 }, hasTouch: true });
        await center(page, 'mobile');
        const cdp = await ctx.newCDPSession(page);
        const a = await page.locator('#mobile .panel-head').boundingBox();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x + 100, y: a.y + 20 }] });
        await sleep(700);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + 300, y: a.y + 20 }] });
        await sleep(100);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await sleep(300);
        assert.equal(await saved(page), null);
        assert.equal(await arranging(page), false);
        return errors;
    },
    async 'hiding a panel moves no other in the DOM, even without moveBefore'(browser) {
        const { page, errors } = await open(browser, WIDE, {
            init: () => {
                delete Element.prototype.moveBefore;
            },
        });
        await page.evaluate(`(${countMoves})()`);
        for (const id of ['meme-2', 'meme-1', 'dev-core'])
            await page.evaluate((id) => document.querySelector(`#${id} > :is(.panel-head, .panel-grab) .panel-close`).click(), id);
        for (let i = 0; i < 3; i++) await page.evaluate(() => document.querySelector('.board-menu button').click());
        assert.equal(await page.evaluate(() => window.__moves), 0);
        assert.equal(await page.evaluate(() => document.querySelectorAll('.panel[hidden]').length), 0);
        return errors;
    },
    async "the click a drag's release fires is no double-click fit"(browser) {
        const { page, errors } = await open(browser);
        await center(page, 'mobile');
        const h0 = (await cells(page, 'mobile'))[3];
        const c = await page.locator('#mobile .panel-edge[data-dir="se"]').boundingBox();
        const x = c.x + c.width / 2,
            y = c.y + c.height / 2;
        await page.mouse.click(x, y); // one click: nothing
        await page.mouse.down({ clickCount: 2 }); // the second press of a pair...
        await page.mouse.move(x, y - 100, { steps: 6 }); // ...turns into a drag
        await page.mouse.up({ clickCount: 2 });
        await sleep(200);
        const h = (await cells(page, 'mobile'))[3];
        assert.ok(h < h0, `the drag shrank it (${h0} -> ${h}), it wasn't fit to its content`);
        return errors;
    },
    async 'crossing into another tier mid-gesture saves nothing there'(browser) {
        const { page, errors } = await open(browser);
        await center(page, 'mobile');
        const h = await page.locator('#mobile .panel-head').boundingBox();
        await page.mouse.move(h.x + 100, h.y + 20);
        await page.mouse.down();
        await page.mouse.move(h.x + 300, h.y + 20, { steps: 5 });
        await page.setViewportSize({ width: 500, height: 900 });
        await sleep(300);
        await page.mouse.up();
        await sleep(200);
        assert.equal(await saved(page, 'phone'), null);
        assert.equal(await page.evaluate(() => document.querySelectorAll('.is-dragging').length), 0);
        return errors;
    },
    async 'a machine caught struggling before the board loads gets the lean board'(browser) {
        const init = () => {
            const t = setInterval(() => {
                if (document.body) {
                    document.body.classList.add('zp-motion-throttled');
                    clearInterval(t);
                }
            }, 1);
        };
        const { page, errors } = await open(browser, WIDE, { init, delayBoard: 600 });
        await sleep(400);
        assert.equal(await page.evaluate(() => document.querySelector('.board').classList.contains('is-lean')), true);
        return errors;
    },
    async 'fit leaves the body without a scrollbar'(browser) {
        const { page, errors } = await open(browser);
        await center(page, 'signals');
        await page.focus('#signals .panel-edge[data-dir="se"]');
        await page.keyboard.press('Enter');
        await sleep(200);
        const [sh, ch] = await page.evaluate(() => {
            const b = document.querySelector('#signals .panel-body');
            return [b.scrollHeight, b.clientHeight];
        });
        assert.ok(sh <= ch, `scrollHeight ${sh} > clientHeight ${ch}`);
        return errors;
    },
    async 'a panel that scrolls inside scrolls to its end, then the page carries on'(browser) {
        const all = [];
        for (const opts of [WIDE, PHONE]) {
            const { ctx, page, errors } = await open(browser, opts);
            all.push(...errors);
            const at = `${opts.viewport.width}px`;
            const body = () =>
                page.evaluate(() => {
                    const b = document.querySelector('#dev-core .panel-body');
                    return [b.scrollTop, b.scrollHeight - b.clientHeight];
                });
            await squeeze(page, 'dev-core');
            assert.ok((await body())[1] > 0, `${at}: Dev Core shows all it holds, so this case tests nothing`);
            await page.evaluate(() => {
                const b = document.querySelector('#dev-core .panel-body').getBoundingClientRect();
                scrollBy({ top: b.top - 100, behavior: 'instant' });
            });
            await sleep(200);
            const box = await page.locator('#dev-core .panel-body').boundingBox();
            const [x, y] = [box.x + box.width / 2, box.y + 150];
            const y0 = await page.evaluate(() => scrollY);
            // A finger swipes up (CDP touch events; a synthesized scroll gesture moves nothing headless), a mouse wheels
            const cdp = opts.hasTouch && (await ctx.newCDPSession(page));
            const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
            for (let n = 0; n < 4; n++) {
                if (!cdp) {
                    for (let i = 0; i < 3; i++) {
                        await page.mouse.move(x, y);
                        await page.mouse.wheel(0, 250);
                        await sleep(60);
                    }
                    continue;
                }
                await touch('touchStart', [{ x, y: y + 200 }]);
                for (let i = 1; i <= 10; i++) {
                    await touch('touchMove', [{ x, y: y + 200 - i * 25 }]);
                    await sleep(16);
                }
                await touch('touchEnd', []);
                await sleep(400);
            }
            await sleep(300);
            const [top, max] = await body();
            assert.ok(top >= max - 1, `${at}: the panel stopped at ${top} of ${max}`);
            assert.ok((await page.evaluate(() => scrollY)) > y0 + 200, `${at}: the page did not carry on past the panel`);
            await ctx.close();
        }
        return all;
    },
    async 'the keyboard moves and resizes'(browser) {
        const { page, errors } = await open(browser);
        const [x, , , h] = await cells(page, 'stack');
        await page.focus('#stack .panel-grip');
        await page.keyboard.press('ArrowRight');
        assert.equal((await cells(page, 'stack'))[0], x + 1);
        await page.focus('#stack .panel-edge[data-dir="se"]');
        await page.keyboard.press('ArrowDown');
        assert.equal((await cells(page, 'stack'))[3], h + 1);
        assert.ok(await saved(page));
        return errors;
    },
    async 'Reset, then Undo, puts the visitor layout back'(browser) {
        const { page, errors } = await open(browser);
        await page.focus('#stack .panel-grip');
        await page.keyboard.press('ArrowRight');
        const mine = await saved(page);
        const reset = page.locator('.board-bar button', { hasText: 'Reset layout' });
        await reset.click();
        assert.equal(await saved(page), null);
        await page.locator('.board-bar button', { hasText: 'Undo reset' }).click();
        assert.equal(await saved(page), mine);
        return errors;
    },
    async 'a panel marked data-collapsed starts as its title bar and opens to its content'(browser) {
        // Mark Rig before board.js reads the markup
        const init = () =>
            new MutationObserver((_, mo) => {
                const p = document.getElementById('rig');
                if (p) {
                    p.dataset.collapsed = '';
                    mo.disconnect();
                }
            }).observe(document, { childList: true, subtree: true });
        const all = [];
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts, { init });
            all.push(...errors);
            const at = `${opts.viewport.width}px`;
            const rig = () =>
                page.evaluate(() => {
                    const p = document.getElementById('rig'),
                        row = parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                    const head = p.querySelector('.panel-head').offsetHeight + 2 * parseFloat(getComputedStyle(p).marginTop) + p.offsetHeight - p.clientHeight;
                    const body = p.querySelector('.panel-body');
                    return {
                        collapsed: p.classList.contains('is-collapsed'),
                        slack: +p.style.getPropertyValue('--h') - head / row,
                        over: body.scrollHeight - body.clientHeight,
                        capped: +p.style.getPropertyValue('--h') >= Math.floor(innerHeight / row),
                    };
                });
            const start = await rig();
            assert.ok(start.collapsed && start.slack >= 0 && start.slack < 1, `${at}: starts as a tight title bar ${JSON.stringify(start)}`);
            assert.equal(await saved(page, opts === WIDE ? '' : 'phone'), null, `${at}: the default saves nothing`);
            await page.click('#rig .panel-collapse');
            await frames(page);
            const opened = await rig();
            assert.ok(!opened.collapsed && (opened.over <= 0 || opened.capped), `${at}: opens to its content (or a screen tall) ${JSON.stringify(opened)}`);
            if (opts === WIDE) {
                await page.locator('.board-bar button', { hasText: 'Reset layout' }).click();
                await frames(page);
                assert.ok((await rig()).collapsed, 'Reset puts it back collapsed');
            }
            await page.context().close();
        }
        return all;
    },
    async "a fold eases open and shut where CSS can't animate it (Firefox, Safari)"(browser) {
        // Chromium playing a browser without interpolate-size
        const init = () => {
            const s = CSS.supports.bind(CSS);
            CSS.supports = (...a) => (String(a[0]).startsWith('interpolate-size') ? false : s(...a));
        };
        const { page, errors } = await open(browser, WIDE, { init, motion: 'no-preference' });
        // ...where <details> snaps open and shut, as it does there
        await page.addStyleTag({ content: '::details-content { transition: none !important; }' });
        // Its height before a click, half way through and at the end: a busy machine may draw no frame in between
        const click = () =>
            page.evaluate(() => {
                const fold = document.querySelector('#rig details.fold'),
                    high = () => Math.round(fold.getBoundingClientRect().height),
                    from = high();
                fold.querySelector('summary').click();
                const [ease] = fold.getAnimations();
                if (!ease) return [from, high(), high()]; // it snaps
                ease.pause();
                ease.currentTime = ease.effect.getTiming().duration / 2;
                const half = high();
                ease.finish();
                return [from, half, high()];
            });
        const ends = () =>
            page.evaluate(() => {
                const fold = document.querySelector('#rig details.fold');
                return [fold.open, Math.round(fold.getBoundingClientRect().height)];
            });
        const [shut, opening, full] = await click();
        assert.ok(opening > shut + 5 && opening < full - 5, `no height in between, opening: ${shut} ${opening} ${full}`);
        assert.deepEqual(await ends(), [true, full]);
        const [, closing] = await click();
        assert.ok(closing > shut + 5 && closing < full - 5, `no height in between, closing: ${full} ${closing} ${shut}`);
        assert.deepEqual(await becomes(ends, [false, shut]), [false, shut], 'ends closed');
        return errors;
    },
    async "a card's tooltip is never cut off by the box it's in (Finance Hub)"(browser) {
        const all = [];
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts, { path: '/financehub.html' });
            all.push(...errors);
            for (const card of await page.locator('.ccGrid .ccCard').all()) {
                await card.scrollIntoViewIfNeeded();
                await card.hover();
                await settled(card); // its lift and the tooltip's move
                const bad = await card.evaluate((c) => {
                    const tip = c.querySelector('.card-tooltip'),
                        r = tip.getBoundingClientRect();
                    const box = c.closest('.panel-body').getBoundingClientRect(),
                        out = [];
                    if (r.top < Math.max(box.top, 0) - 0.5 || r.bottom > Math.min(box.bottom, innerHeight) + 0.5)
                        out.push(`cut ${Math.round(r.top)}-${Math.round(r.bottom)} vs ${Math.round(box.top)}-${Math.round(box.bottom)}`);
                    if (r.left < box.left - 0.5 || r.right > box.right + 0.5)
                        out.push(`cut at the side ${Math.round(r.left)}-${Math.round(r.right)} vs ${Math.round(box.left)}-${Math.round(box.right)}`);
                    tip.style.pointerEvents = 'auto'; // it ignores the pointer; ask what paints on top at its middle
                    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                    tip.style.removeProperty('pointer-events');
                    if (!tip.contains(top)) out.push(`under ${top?.className}`);
                    return out.join('; ');
                });
                assert.equal(bad, '', `${opts.viewport.width}px: ${await card.locator('.card-title').textContent()}'s tooltip: ${bad}`);
            }
            const [sw, cw] = await page.evaluate(() => {
                const b = document.querySelector('#cc-cards .panel-body');
                return [b.scrollWidth, b.clientWidth];
            });
            assert.ok(sw <= cw, `${opts.viewport.width}px: the card panel scrolls sideways (${sw} > ${cw})`);
            await page.context().close();
        }
        return all;
    },
    async 'at a narrower desktop window the default rows grow to their content'(browser) {
        const all = [];
        for (const [path, viewport] of [
            ['/nexus.html', { width: 1100, height: 1000 }],
            ['/financehub.html', { width: 1280, height: 720 }],
        ]) {
            const { page, errors } = await open(browser, { viewport }, { path });
            all.push(...errors);
            const short = await page.evaluate(() =>
                [...document.querySelectorAll('.board > .panel:not(.panel-media):not(.is-collapsed):not([hidden])')].flatMap((p) => {
                    const b = p.querySelector('.panel-body'),
                        row = parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                    const capped = +p.style.getPropertyValue('--h') >= Math.floor(innerHeight / row);
                    return b.scrollHeight - b.clientHeight > 1 && !capped ? [`${p.id} ${b.scrollHeight - b.clientHeight}px`] : [];
                }),
            );
            assert.deepEqual(short, [], `${path} at ${viewport.width}px: panels scrolling inside`);
            await page.context().close();
        }
        return all;
    },
    async "storage blocked (cookies off): Finance Hub shows its slides, home's pills fill in, the Lounge's filter works; arrows typed in a field move its cursor, not the slides"(
        browser,
    ) {
        const all = [];
        // Touching localStorage at all throws, as it does with site data blocked
        const init = () =>
            Object.defineProperty(window, 'localStorage', {
                get() {
                    throw new DOMException('Access is denied for this document.', 'SecurityError');
                },
            });
        {
            const { page, errors } = await open(browser, WIDE, { path: '/financehub.html', init });
            all.push(...errors);
            const at = () =>
                page.evaluate(() => [
                    [...document.querySelectorAll('.slide')].findIndex((s) => s.classList.contains('active-slide')),
                    document.querySelector('.sliderView').offsetHeight > 0,
                ]);
            assert.deepEqual(await at(), [0, true], 'Finance Hub: [the slide shown, the slider has height]');
            await page.click('#slide-next');
            assert.deepEqual(await at(), [1, true], 'Finance Hub: the next slide');
            await page.context().close();
        }
        {
            const worklinks = { email: 'a@b.c', pills: [{ internal: '/in', external: 'https://example.com/out', internalText: 'In', externalText: 'Out' }] };
            const route = [
                (url) => url.pathname.endsWith('/config/worklinks.json'),
                (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(worklinks) }),
            ];
            const { page, errors } = await open(browser, WIDE, { path: '/', init, route });
            all.push(...errors);
            const pills = () =>
                page.evaluate(() => [...document.querySelectorAll('#workLinks .pillBtn')].map((a) => `${a.textContent} ${a.getAttribute('href')}`));
            assert.deepEqual(await pills(), ['In /in'], 'home: the Amazonian pills');
            await page.evaluate(() => document.getElementById('linkToggle').click());
            assert.deepEqual(await pills(), ['Out https://example.com/out'], 'home: the pills switched to external');
            await page.context().close();
        }
        {
            const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html', init });
            all.push(...errors);
            await page.evaluate(() => document.querySelector('.filter-btn:not([data-category="all"])').click());
            assert.ok(
                await page.evaluate(() => document.querySelectorAll('.category-box.is-faded').length > 0),
                'the Lounge: a filter fades the other categories',
            );
            await page.context().close();
        }
        // Storage working: the chat's field takes its arrows on Finance Hub, the slider stays put
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html' });
        all.push(...errors);
        await page.click('#zp-orb-demo');
        await page.waitForSelector('#zp-chat-panel.open');
        await page.focus('#zp-chat-input');
        await page.keyboard.type('hello');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'zp-chat-input', 'the chat field has no focus, so this tests nothing');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        assert.equal(
            await page.evaluate(() => [...document.querySelectorAll('.slide')].findIndex((s) => s.classList.contains('active-slide'))),
            0,
            'arrows typed in the chat field flipped the slides',
        );
        return all.concat(errors);
    },
    async "Home: Let's Vibe and the Discord button open native dialogs that take focus and give it back, close by Escape, ✕ or the dark around them, and hold the page still"(
        browser,
    ) {
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        const state = (id) =>
            page.evaluate(
                (id) => [
                    document.getElementById(id).open,
                    document.activeElement.id || document.activeElement.className,
                    getComputedStyle(document.body).overflowY,
                ],
                id,
            );
        for (const [opener, id] of [
            ['#openctaPopup', 'ctaPopup'],
            ['#discordSocial', 'discordPopup'],
        ]) {
            await page.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), opener);
            await page.click(opener);
            const shown = await state(id);
            const inside = await page.evaluate((id) => document.getElementById(id).contains(document.activeElement), id);
            // Tab stays in it (the page behind is inert)
            for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
            const kept = await page.evaluate(
                (id) => document.getElementById(id).contains(document.activeElement) || document.activeElement === document.body,
                id,
            );
            await page.keyboard.press('Escape');
            const closed = await state(id);
            assert.deepEqual(
                [shown[0], inside, shown[2], kept, closed[0], closed[1], closed[2]],
                [true, true, 'hidden', true, false, opener.slice(1), 'visible'],
                `${id}: [open, focus inside, page held, Tab kept inside, closed by Escape, focus back on its button, page free] ${JSON.stringify([shown, closed])}`,
            );
            // ✕, then the dark around the card
            await page.click(opener);
            await page.click(`#${id} .ctaPopup-close`);
            const byX = (await state(id))[0];
            await page.click(opener);
            await page.mouse.click(8, 8);
            assert.deepEqual([byX, (await state(id))[0]], [false, false], `${id}: closed by ✕, and by a click on the dark around it`);
        }
        // By keyboard: Enter on Let's Vibe, Tab to Finance Hub, Enter. Focus lands on the box it glides to, so the next Tab carries on
        // from there instead of throwing the page back up to Let's Vibe
        await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
        await page.focus('#openctaPopup');
        await page.keyboard.press('Enter');
        while ((await page.evaluate(() => document.activeElement.dataset.target)) !== 'finance') await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
        await page
            .waitForFunction(() => Math.abs(document.getElementById('finance').getBoundingClientRect().top - 72) < 2, null, { timeout: 10000 })
            .catch(() => {});
        const landed = await page.evaluate(() => [document.activeElement.id, Math.round(document.getElementById('finance').getBoundingClientRect().top)]);
        await page.keyboard.press('Tab');
        await sleep(400);
        const tabbed = await page.evaluate(() => [
            document.getElementById('finance').contains(document.activeElement),
            Math.round(document.getElementById('finance').getBoundingClientRect().top),
        ]);
        assert.deepEqual(
            [landed[0], tabbed[0], Math.abs(tabbed[1] - landed[1]) < 200],
            ['finance', true, true],
            `after a pick by keyboard: [focus, the next Tab inside Finance, the page held] ${JSON.stringify([landed, tabbed])}`,
        );
        // A phone on its side: the card is taller than the screen, and scrolls from its top (its ✕ in reach) instead of being cut off above it
        await page.setViewportSize({ width: 844, height: 390 });
        await page.evaluate(() => document.getElementById('openctaPopup').click());
        await sleep(300);
        const top = await page.evaluate(() => {
            const d = document.getElementById('ctaPopup');
            d.scrollTop = 0;
            return Math.round(d.querySelector('.ctaPopup-close').getBoundingClientRect().top);
        });
        assert.ok(top >= 0, `landscape phone: the ✕ sits ${top}px from the screen's top`);
        return errors;
    },
    async "pictures hold their shape before they arrive (each tag carries its file's width and height), and home's below the first screen wait to load"(
        browser,
    ) {
        const all = [];
        // Each picture's box: with the pictures never arriving, then with them in (scrolled through, so each lazy one loads)
        const boxes = (page) =>
            page.evaluate(() =>
                [...document.querySelectorAll('img')]
                    .filter((i) => !i.closest('.random-meme-fixed') && i.getClientRects().length)
                    .map((i) => {
                        const r = i.getBoundingClientRect();
                        return `${i.getAttribute('src')} ${i.hasAttribute('width') && i.hasAttribute('height') ? '' : 'no size '}${Math.round(r.width)}x${Math.round(r.height)}`;
                    }),
            );
        for (const path of ['/', '/financehub.html', '/thelounge.html']) {
            const held = await open(browser, WIDE, { path, route: [(url) => /\/assets\/(images|icons)\//.test(url.pathname), () => {}] });
            const waiting = await boxes(held.page);
            await held.page.context().close();
            const { page, errors } = await open(browser, WIDE, { path });
            all.push(...errors);
            await page.evaluate(async () => {
                for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
                    scrollTo(0, y);
                    await new Promise((r) => setTimeout(r, 60));
                }
                scrollTo(0, 0);
            });
            await sleep(800);
            const arrived = await boxes(page);
            const off = waiting.filter((b, i) => b !== arrived[i] || b.includes('no size')).map((b) => `${b} -> ${arrived[waiting.indexOf(b)]}`);
            assert.deepEqual(off, [], `${path}: pictures whose box changes as they arrive: ${JSON.stringify(off)}`);
            await page.context().close();
        }
        // Home's first screen is its hero: the boxes' pictures under it wait until they're scrolled near, and the card carousel's
        // past its side until it's swiped
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        all.push(...errors);
        const waiting = () =>
            page.evaluate(() =>
                [...document.querySelectorAll('.board img')].filter((i) => !(i.complete && i.naturalWidth)).map((i) => i.getAttribute('src').split('/').pop()),
            );
        const first = (await waiting()).length;
        await page.evaluate(async () => {
            for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
                scrollTo(0, y);
                await new Promise((r) => setTimeout(r, 80));
            }
        });
        const inView = () =>
            page.evaluate(
                () =>
                    [...document.querySelectorAll('.board img')]
                        .filter((i) => !(i.complete && i.naturalWidth))
                        .filter((i) => {
                            const c = i.closest('.card-scroll-container')?.getBoundingClientRect(),
                                r = i.getBoundingClientRect();
                            return !c || (r.left < c.right && r.right > c.left);
                        }).length,
            );
        const unswiped = await becomes(inView, 0);
        await page.evaluate(() => {
            const c = document.querySelector('.card-scroll-container');
            c.scrollIntoView({ block: 'center' });
            c.scrollLeft = c.scrollWidth;
        });
        assert.deepEqual(
            [first > 0, unswiped, await becomes(waiting, [])],
            [true, 0, []],
            `home's board pictures: [some waited at first (${first}), any in view still waiting once scrolled, any waiting once the carousel is swiped]`,
        );
        return all.concat(errors);
    },
    async 'Video.js loads with the first video meme, its stylesheet where it sat in the head; a page dealt only pictures fetches neither'(browser) {
        const all = [];
        const webm = `/assets/memes/${fs.readdirSync(path.join(__dirname, '..', 'public', 'assets', 'memes')).find((f) => f.endsWith('.webm'))}`;
        // On an iPhone the player puts a copy in the video's place. A Chromium page is one for it without userAgentData, which names Chromium
        const init = () => delete Navigator.prototype.userAgentData;
        for (const [meme, device] of [
            ['/assets/images/Image_not_available.webp', WIDE],
            [webm, WIDE],
            [webm, devices['iPhone 15']],
        ]) {
            const route = [
                (url) => url.pathname.endsWith('/meme-list.json'),
                (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify([meme]) }),
            ];
            const { page, errors } = await open(browser, device, { path: '/thelounge.html', route, init: device === WIDE ? undefined : init });
            all.push(...errors);
            await center(page, 'meme-1');
            await sleep(1500);
            const got = await page.evaluate(() => [
                performance
                    .getEntriesByType('resource')
                    .filter((r) => r.name.includes('/videojs/'))
                    .map((r) => r.name.split('/').pop())
                    .sort(),
                [...document.querySelectorAll('link[rel=stylesheet]')]
                    .map((l) => l.getAttribute('href').split('/').pop())
                    .filter((h) => /video-js|meme-video/.test(h)),
                !!document.querySelector('#meme-1 .video-js'),
            ]);
            assert.deepEqual(
                got,
                meme.endsWith('.webm') ? [['video-js.min.css', 'video.min.js'], ['video-js.min.css', 'meme-video.css'], true] : [[], ['meme-video.css'], false],
                `${meme}, ${device.userAgent || 'a wide window'}: [fetched, sheet order, a player]`,
            );
            await page.context().close();
        }
        return all;
    },
    async "Home: a box's ↺ doesn't throw the page back up: measuring holds the board's height, so a page scrolled to its end isn't cut short under the visitor"(
        browser,
    ) {
        const all = [];
        // Doshus's case (2026-10-17): the Lounge's links block stretched (its box grows, Finance sits lower), the chart block taller, the
        // page scrolled to its end. Finance's ↺ re-measures the page, which renders the markup's cells for a moment: the page was cut
        // short then, the scroll clamped, and Firefox left it there (a screen up). Each scroll position the board's reads see is
        // sampled; none may dip under where the page ends up
        for (const motion of ['reduce', 'no-preference']) {
            const { page, errors } = await open(browser, WIDE, { path: '/', motion });
            all.push(...errors);
            for (const [id, n] of [
                ['lg-links', 30],
                ['fin-chart', 6],
            ]) {
                await page.focus(`#${id} > .panel-edge[data-dir="se"]`);
                for (let i = 0; i < n; i++) await page.keyboard.press('ArrowDown');
            }
            await sleep(600);
            await steady(page);
            await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
            await sleep(300);
            await page.evaluate(() => {
                window.__seen = [];
                const g = Element.prototype.getBoundingClientRect;
                Element.prototype.getBoundingClientRect = function () {
                    window.__seen.push(scrollY);
                    return g.call(this);
                };
            });
            await page.evaluate(() => [...document.querySelectorAll('#finance > .panel-head .board-tools button')].find((b) => b.textContent === '↺').click());
            await sleep(800);
            const [lowest, end, bottom, blank] = await page.evaluate(() => {
                const body = document.querySelector('#finance > .panel-body');
                return [
                    Math.round(Math.min(...window.__seen)),
                    Math.round(scrollY),
                    document.documentElement.scrollHeight - innerHeight,
                    Math.round(
                        body.getBoundingClientRect().bottom -
                            body.querySelector('.board').getBoundingClientRect().bottom -
                            parseFloat(getComputedStyle(body).paddingBottom),
                    ),
                ];
            });
            assert.deepEqual(
                [lowest, end, blank < 32],
                [end, bottom, true],
                `${motion}: [the lowest scroll the board's reads saw, where it ended, the box holding its blocks (${blank}px under them)] (the page's end is ${bottom})`,
            );
            await page.context().close();
        }
        return all;
    },
    async "a window narrowed within its tier, the page at its end: measuring holds the page's height there too (the Lounge on a phone, Nexus on a Fold)"(
        browser,
    ) {
        const all = [];
        for (const [opts, path] of [
            [PHONE, '/thelounge'],
            [FOLD, '/nexus'],
        ]) {
            const { page, errors } = await open(browser, opts, { path });
            all.push(...errors);
            await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
            await sleep(300);
            await page.evaluate(() => {
                window.__seen = [];
                const g = Element.prototype.getBoundingClientRect;
                Element.prototype.getBoundingClientRect = function () {
                    window.__seen.push(scrollY);
                    return g.call(this);
                };
            });
            await page.setViewportSize({ width: opts.viewport.width - 20, height: opts.viewport.height });
            await sleep(800);
            await steady(page);
            const [reads, lowest, end] = await page.evaluate(() => [window.__seen.length, Math.round(Math.min(...window.__seen)), Math.round(scrollY)]);
            assert.ok(reads && lowest >= end - 1, `${path}: the lowest scroll the board's ${reads} reads saw is ${lowest}, under where it ended (${end})`);
            await page.context().close();
        }
        return all;
    },
    async "Home: the Bitcoin chart hears its block resize (CoinGecko's widget redraws to its width only on the window's resize)"(browser) {
        // A stand-in for the widget (the suite keeps outside hosts blocked) that counts the window's resizes, as the real one redraws on them
        const stub =
            'customElements.define("gecko-coin-price-chart-widget", class extends HTMLElement { connectedCallback() { window.__redraws = 0; addEventListener("resize", () => window.__redraws++); } });';
        const route = [(url) => url.hostname === 'widgets.coingecko.com', (r) => r.fulfill({ contentType: 'text/javascript', body: stub })];
        const { page, errors } = await open(browser, WIDE, { path: '/', route });
        await center(page, 'fin-chart');
        const before = await page.evaluate(() => window.__redraws);
        await page.focus('#fin-chart > .panel-edge[data-dir="se"]');
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
        await sleep(600);
        assert.ok((await page.evaluate(() => window.__redraws)) > before, `the chart heard no resize when its block narrowed (${before} before)`);
        await steady(page);
        // Those resizes leave the window's width as it was, so no board measures again for them, nor for a window only made shorter
        // (a phone's address bar, devtools docked below)
        await page.evaluate(() => {
            window.__measured = 0;
            const count = new MutationObserver((m) => {
                window.__measured += m.length;
            });
            document.querySelectorAll('.board').forEach((b) => count.observe(b, { attributeFilter: ['style'] }));
        });
        await page.evaluate(() => {
            for (let i = 0; i < 3; i++) dispatchEvent(new Event('resize'));
        });
        await page.setViewportSize({ width: WIDE.viewport.width, height: WIDE.viewport.height - 200 });
        await sleep(600);
        assert.equal(await page.evaluate(() => window.__measured), 0, 'board style changes after resizes that kept the width');
        return errors;
    },
    async "the 404 page, served at a missing address however deep, is styled and links to the site's pages"(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/a/b/nope' });
        const got = await page.evaluate(() => [
            getComputedStyle(document.body).fontFamily.split(',')[0],
            getComputedStyle(document.querySelector('.sticky-footer')).position,
            [...document.querySelectorAll('.footer-nav a')].map((a) => new URL(a.href).pathname),
        ]);
        assert.deepEqual(got, ['"Nata Sans"', 'fixed', ['/', '/thelounge', '/financehub', '/nexus']], '[font, footer, links]');
        return errors;
    },
    async 'Finance Hub: the slider follows a slide that shrinks, even while panels glide'(browser) {
        const init = () => localStorage.setItem('financeSlidePosition', '4');
        const { page, errors } = await open(browser, WIDE, { init, motion: 'no-preference', path: '/financehub.html' });
        await page.click('#nw-budget .panel-collapse');
        await sleep(1600); // past the glide
        const [view, slide] = await page.evaluate(() => [
            document.querySelector('.sliderView').getBoundingClientRect().height,
            document.querySelector('.slide.active-slide').offsetHeight,
        ]);
        assert.ok(Math.abs(view - slide) < 2, `the window is ${Math.round(view)}px on a ${slide}px slide`);
        return errors;
    },
    async "Finance Hub: the last panel is clear of the footer and Zephyy's orb at the end of the page"(browser) {
        const all = [];
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts, { path: '/financehub.html' });
            all.push(...errors);
            await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
            await sleep(400);
            const hit = await page.evaluate(() => {
                const b = document.querySelector('#cc-banks .panel-collapse').getBoundingClientRect();
                return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('.panel-collapse') ? 'ok' : 'covered';
            });
            assert.equal(hit, 'ok', `${opts.viewport.width}px: Bank Accounts' ▾ is covered`);
            await page.context().close();
        }
        return all;
    },
    async 'a first-row card or link button lifting on hover keeps its whole border in view'(browser) {
        const all = [];
        for (const [path, sel] of [
            ['/financehub.html', '#cc-cards .ccCard'],
            ['/financehub.html', '#cc-tools .qlBtn'],
            ['/nexus.html', '#rig .qlBtn'],
        ]) {
            const { page, errors } = await open(browser, { viewport: { width: 696, height: 824 } }, { path });
            all.push(...errors);
            const first = page.locator(sel).first();
            await first.scrollIntoViewIfNeeded();
            await first.hover();
            await settled(first);
            const cut = await first.evaluate((n) => n.getBoundingClientRect().top - n.closest('.panel-body').getBoundingClientRect().top);
            assert.ok(cut >= 0, `${path} ${sel}: its top edge is ${-cut.toFixed(1)}px past the panel body's`);
            await page.context().close();
        }
        return all;
    },
    async "Finance Hub: a card's tooltip stays on top while it slides away"(browser) {
        const { page, errors } = await open(browser, { viewport: { width: 696, height: 824 } }, { path: '/financehub.html', motion: 'no-preference' });
        const card = page.locator('#cc-cards .ccCard').first();
        // As the pointer leaves the card or comes to it (`event`), whatever moves among the cards is held still just after its start, half way
        // and just before the tooltip's own move is over: is it on top each time? Set before the pointer moves, read after
        const watch = (event) =>
            card.evaluate((c, event) => {
                const tip = c.querySelector('.card-tooltip');
                const look = () => {
                    if (getComputedStyle(tip).visibility !== 'visible') return 'not there';
                    const t = tip.getBoundingClientRect();
                    tip.style.pointerEvents = 'auto';
                    const top = document.elementFromPoint(t.left + t.width / 2, event === 'pointerenter' ? t.top + t.height / 2 : t.bottom - 6);
                    tip.style.removeProperty('pointer-events');
                    return tip.contains(top) ? 'on top' : `under ${top?.closest('.ccCard')?.querySelector('.card-title')?.textContent ?? top?.className}`;
                };
                const seen = new Promise((resolve) => {
                    const held = () => {
                        const moving = document.getElementById('cc-cards').getAnimations({ subtree: true });
                        const at = (ms) => {
                            for (const a of moving) {
                                a.pause();
                                a.currentTime = ms;
                            }
                            return look();
                        };
                        const end = Math.max(0, ...tip.getAnimations().map((a) => a.effect.getComputedTiming().endTime));
                        resolve([10, end / 2, end - 10].map(at));
                        for (const a of moving) a.finish();
                    };
                    c.addEventListener(event, held, { once: true });
                });
                window.__tip = Promise.race([seen, new Promise((r) => setTimeout(r, 5000, `no ${event} in 5s`))]);
            }, event);
        const onTop = () => page.evaluate(() => window.__tip);
        const always = ['on top', 'on top', 'on top'];
        await card.scrollIntoViewIfNeeded();
        await card.hover();
        await settled(card);
        const b = await card.boundingBox();
        await watch('pointerleave');
        await page.mouse.move(b.x + b.width / 2, b.y + b.height + 12); // into the gap above the next row
        assert.deepEqual(await onTop(), always, 'the card just left');
        // Back up to a card the pointer left behind: the card now hovered is on top, not the one just left
        const below = await page.evaluate(() => {
            const cs = [...document.querySelectorAll('#cc-cards .ccCard')],
                a = cs[0].getBoundingClientRect();
            return cs.findIndex((c) => {
                const r = c.getBoundingClientRect();
                return Math.abs(r.left - a.left) < 2 && r.top > a.bottom;
            });
        });
        const lower = page.locator('#cc-cards .ccCard').nth(below);
        await lower.hover();
        await settled(lower);
        await watch('pointerenter');
        await card.hover();
        assert.deepEqual(await onTop(), always, 'the card just hovered');
        return errors;
    },
    async 'Finance Hub: the slide nav sticks while the slides scroll under it, and a new slide starts at its top'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html' });
        await center(page, 'cc-tools');
        const top = await page.evaluate(() => document.querySelector('.slideNav').getBoundingClientRect().top);
        assert.ok(top >= 0 && top < 40, `the nav sits at ${Math.round(top)}px`);
        // The stuck wrap's empty sides beside the nav pass the pointer through to the slide below
        const side = await page.evaluate(() => {
            const w = document.querySelector('.sliderWrap').getBoundingClientRect(),
                n = document.querySelector('.slideNav').getBoundingClientRect();
            return document.elementFromPoint(w.left + (n.left - w.left) / 2, n.top + n.height / 2)?.closest('.sliderWrap') ? 'swallowed' : 'through';
        });
        assert.equal(side, 'through');
        // A card's tooltip flips under the card rather than going under the nav
        const card = page.locator('#cc-cards .ccCard').nth(8);
        await card.evaluate((c) => {
            document.documentElement.style.scrollBehavior = 'auto';
            scrollBy(0, c.getBoundingClientRect().top - 160);
        });
        await card.hover();
        await settled(card);
        const [tipTop, navBottom] = await card.evaluate((c) => [
            c.querySelector('.card-tooltip').getBoundingClientRect().top,
            document.querySelector('.slideNav').getBoundingClientRect().bottom,
        ]);
        assert.ok(tipTop >= navBottom - 0.5, `the tooltip starts ${Math.round(navBottom - tipTop)}px under the nav`);
        await page.click('.nav-dot[data-slide="4"]');
        await sleep(300);
        const [nav, view] = await page.evaluate(() => [
            document.querySelector('.slideNav').getBoundingClientRect().bottom,
            document.querySelector('.sliderView').getBoundingClientRect().top,
        ]);
        assert.ok(Math.abs(nav - view) < 2, `the new slide starts ${Math.round(view - nav)}px from the nav`);
        return errors;
    },
    async "Finance Hub: the CTA lands the nav where it sticks; a last-row card's tooltip doesn't flip into no room"(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html' });
        await page.click('.hero .cta-button');
        await sleep(300);
        const at = await page.evaluate(() => document.querySelector('.slideNav').getBoundingClientRect().top);
        assert.ok(Math.abs(at - 32) < 3, `the CTA lands the nav at ${Math.round(at)}px`);
        // Tabbing on into the nav (it sits in the room the page keeps for it) scrolls nothing
        const y = await page.evaluate(() => scrollY);
        for (let i = 0; i < 6 && !(await page.evaluate(() => !!document.activeElement?.closest('.slideNav'))); i++) await page.keyboard.press('Tab');
        assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.slideNav')), 'Tab never reached the nav');
        await sleep(300);
        assert.equal(await page.evaluate(() => scrollY), y, 'focusing the nav scrolled the page');
        const card = page.locator('#cc-cards .ccCard').last();
        // 20px under the stuck nav (it sticks 2rem from the top)
        await card.evaluate((c) => {
            document.documentElement.style.scrollBehavior = 'auto';
            scrollTo(0, c.getBoundingClientRect().top + scrollY - (32 + document.querySelector('.slideNav').offsetHeight + 20));
        });
        await frames(page);
        const b = await card.boundingBox();
        assert.ok(
            Math.abs(b.y - (await page.evaluate(() => document.querySelector('.slideNav').getBoundingClientRect().bottom)) - 20) < 3,
            'the card is not where the case needs it',
        );
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); // a hover() would scroll it into view first
        await settled(card);
        assert.equal(await card.evaluate((c) => c.classList.contains('tip-below')), false, 'flipped under the last row');
        await page.mouse.move(5, 500);
        await settled(card);
        const over = await page.evaluate(() => {
            const b = document.querySelector('#cc-cards .panel-body');
            return b.scrollHeight - b.clientHeight;
        });
        assert.ok(over <= 0, `the card panel scrolls ${over}px after the tooltip went`);
        // A tooltip that flipped under its card goes back above once it has slid away
        const first = page.locator('#cc-cards .ccCard').first();
        await first.hover();
        await settled(first);
        assert.equal(await first.evaluate((c) => c.classList.contains('tip-below')), true, "the first row's tooltip didn't flip, so this part tests nothing");
        await page.mouse.move(5, 500);
        await settled(first);
        await frames(page); // the transitionend that moves it back comes with the animation's end
        assert.equal(await first.evaluate((c) => c.classList.contains('tip-below')), false, 'still flipped after it went');
        return errors;
    },
    async 'Finance Hub: a flipped tooltip hops back above only once hidden; in a squeezed panel it shows on the roomier side'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html', motion: 'no-preference' });
        await page.evaluate(() => {
            document.documentElement.style.scrollBehavior = 'auto';
            document.getElementById('cc-cards').scrollIntoView({ block: 'center' });
        }); // no glide to race
        await sleep(150);
        const first = page.locator('#cc-cards .ccCard').first();
        // A short hover, left mid-slide: its move ends before its fade, and it must not hop above the card while it still shows
        let hops = 0;
        for (const ms of [240, 270, 300, 330]) {
            await first.hover();
            await sleep(ms);
            assert.equal(await first.evaluate((c) => c.classList.contains('tip-below')), true, "the first row's tooltip didn't flip, so this tests nothing");
            await page.mouse.move(5, 500);
            hops += await first.evaluate(
                (c) =>
                    new Promise((done) => {
                        const tip = c.querySelector('.card-tooltip'),
                            t0 = performance.now();
                        let n = 0;
                        const look = () => {
                            if (getComputedStyle(tip).visibility === 'visible' && !c.classList.contains('tip-below')) n++;
                            if (performance.now() - t0 < 500) requestAnimationFrame(look);
                            else done(n);
                        };
                        requestAnimationFrame(look);
                    }),
            );
        }
        assert.equal(hops, 0, 'frames with the tooltip above the card while it still showed');
        await page.focus('#cc-cards .panel-edge[data-dir="se"]');
        while ((await page.evaluate(() => +document.getElementById('cc-cards').style.getPropertyValue('--h'))) > 9) await page.keyboard.press('ArrowUp');
        await sleep(800);
        await first.hover();
        await settled(first);
        const shown = await first.evaluate((c) => {
            const t = c.querySelector('.card-tooltip').getBoundingClientRect(),
                b = c.closest('.panel-body').getBoundingClientRect();
            return Math.max(0, Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top));
        });
        assert.ok(shown > 20, `only ${Math.round(shown)}px of the tooltip shows`);
        return errors;
    },
    async 'Finance Hub: a phone on its side keeps the nav in the page, and nothing makes room for it'(browser) {
        const { page, errors } = await open(browser, { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true }, { path: '/financehub.html' });
        assert.deepEqual(
            await page.evaluate(() => {
                const w = getComputedStyle(document.querySelector('.sliderWrap'));
                return [w.position, w.top, getComputedStyle(document.documentElement).scrollPaddingTop];
            }),
            ['relative', '0px', '0px'],
        );
        await page.evaluate(() => document.querySelector('.hero .cta-button').click());
        await sleep(300);
        const at = await page.evaluate(() => document.querySelector('.slideNav').getBoundingClientRect().top);
        assert.ok(Math.abs(at) < 3, `the CTA lands the nav at ${Math.round(at)}px`);
        return errors;
    },
    async 'Finance Hub: a drag scrolls the page up from just under the stuck nav, even with a nav dot keyboard-focused'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html' });
        await center(page, 'cc-tools'); // the nav stuck on screen
        const dot = await page.locator('.nav-dot.active').boundingBox();
        await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2); // a mouse click leaves the dot focused
        await page.keyboard.press('ArrowRight'); // and a key there makes that focus visible (over and back, to the same slide)
        await page.keyboard.press('ArrowLeft');
        assert.ok(await page.evaluate(() => !!document.querySelector('.slideNav :focus-visible')), 'no visible focus on the nav, so that part tests nothing');
        await center(page, 'cc-tools');
        const h = await page.locator('#cc-tools .panel-head').boundingBox();
        const nav = await page.evaluate(() => document.querySelector('.slideNav').getBoundingClientRect().bottom);
        const y0 = await page.evaluate(() => scrollY);
        await page.mouse.move(h.x + 100, h.y + 20);
        await page.mouse.down();
        await page.mouse.move(h.x + 110, h.y + 30, { steps: 3 });
        await page.mouse.move(h.x + 110, nav + 20, { steps: 8 }); // under the nav, below the bare 64px edge
        await sleep(500);
        const y1 = await page.evaluate(() => scrollY);
        await page.keyboard.press('Escape');
        await page.mouse.up();
        assert.ok(y1 < y0 - 20, `the page didn't scroll (${y0} → ${y1})`);
        return errors;
    },
    async "Finance Hub: the hero holds the showing slide's board bar, and only that one"(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html' });
        const shown = () =>
            page.evaluate(() =>
                [...document.querySelectorAll('.board-bar')]
                    .filter((b) => b.checkVisibility())
                    .map((b) => `${b.parentElement.className}:${b.dataset.boardBar}`),
            );
        assert.deepEqual(await shown(), ['hero:finance-credit']);
        await page.click('.nav-dot[data-slide="3"]');
        assert.deepEqual(await shown(), ['hero:finance-taxes']);
        // A slide's Add widget menu closes with its bar
        await page.click('#tax-filing .panel-close');
        await page.click('[data-board-bar="finance-taxes"] button[popovertarget]');
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.evaluate(() => !!document.querySelector('.board-menu:popover-open')), false, 'the menu stayed open');
        return errors;
    },
    async 'Finance Hub: no bar shows in the hero before the slider picks its slide'(browser) {
        const ctx = await browser.newContext({ ...WIDE, reducedMotion: 'reduce' });
        await ctx.route(
            (url) => !url.href.startsWith(base),
            (r) => r.abort(),
        );
        let looked;
        const slow = new Promise((r) => (looked = r));
        await ctx.route('**/js/finance.js', (r) => slow.then(() => r.continue())); // a slow second script: it comes once the test has looked
        const page = await ctx.newPage();
        page.goto(base + '/financehub.html').catch(() => {});
        await page.waitForSelector('.board-bar', { state: 'attached' });
        await sleep(300);
        const bars = () => page.evaluate(() => [...document.querySelectorAll('.board-bar')].filter((b) => b.checkVisibility()).length);
        assert.equal(await bars(), 0);
        looked();
        await page.waitForLoadState('load');
        assert.equal(await becomes(bars, 1), 1);
        return [];
    },
    async 'Finance Hub: no link button cuts its label at the edge'(browser) {
        const all = [];
        for (const width of [390, 520, 901, 1100, 1440]) {
            const { page, errors } = await open(browser, { viewport: { width, height: 900 } }, { path: '/financehub.html' });
            all.push(...errors);
            const cut = await page.evaluate(() =>
                [...document.querySelectorAll('.slide .qlBtn')].filter((a) => a.scrollWidth > a.clientWidth + 1).map((a) => a.textContent.trim()),
            );
            assert.deepEqual(cut, [], `${width}px`);
            await page.context().close();
        }
        return all;
    },
    async 'at a roomy window the wide default follows the markup and compacts the Home teaser'(browser) {
        const all = [];
        for (const path of ['/nexus.html', '/financehub.html', '/thelounge.html', '/']) {
            const { page, errors } = await open(browser, { viewport: { width: 1920, height: 2600 } }, { path });
            all.push(...errors);
            const moved = await page.evaluate(() =>
                [...document.querySelectorAll('.board > .panel')].flatMap((p) => {
                    const keys = 'collapsed' in p.dataset ? ['x', 'y', 'w'] : ['x', 'y', 'w', 'h']; // a collapsed bar's height is measured
                    const got = keys.map((k) => p.style.getPropertyValue('--' + k)).join(),
                        want = keys.map((k) => p.dataset[k]).join();
                    return got === want ? [] : [`${p.id} ${want} → ${got}`];
                }),
            );
            // The prototype keeps the original outer cells, including Finance, for saved layouts.
            // The tall board compacts the teaser and moves Finance up by the same number of rows.
            assert.deepEqual(moved, path === '/' ? ['lounge 1,90,24,33 → 1,90,24,9', 'finance 1,126,24,28 → 1,102,24,28'] : [], path);
            await page.context().close();
        }
        return all;
    },
    async 'default heights are measured again as pictures arrive'(browser) {
        const all = [];
        for (const opts of [{ viewport: { width: 1200, height: 900 } }, { ...PHONE, viewport: { width: 390, height: 2400 } }]) {
            // tall: the cards fit under the cap
            const ctx = await browser.newContext({ ...opts, reducedMotion: 'reduce' });
            await ctx.route(
                (url) => !url.href.startsWith(base),
                (r) => r.abort(),
            );
            await ctx.route('**/assets/images/**', async (r) => {
                await sleep(1500);
                r.continue();
            }); // a slow connection
            const page = await ctx.newPage();
            const errors = [];
            page.on('pageerror', (e) => errors.push(e.message));
            await page.goto(base + '/financehub.html', { waitUntil: 'load' });
            await sleep(500);
            const short = await page.evaluate(() => {
                const p = document.getElementById('cc-cards'),
                    b = p.querySelector('.panel-body');
                const capped = +p.style.getPropertyValue('--h') >= Math.floor(innerHeight / parseFloat(getComputedStyle(p.parentElement).gridAutoRows));
                return capped ? 0 : b.scrollHeight - b.clientHeight;
            });
            assert.ok(short <= 1, `${opts.viewport.width}px: the card panel is ${short}px short of its pictures`);
            all.push(...errors);
            await ctx.close();
        }
        return all;
    },
    async 'a re-measure skipped while the layout was arranged runs once it is back at its default'(browser) {
        const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
        await ctx.route(
            (url) => !url.href.startsWith(base),
            (r) => r.abort(),
        );
        await ctx.route('**/assets/images/**', async (r) => {
            await sleep(1500);
            r.continue();
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(base + '/financehub.html', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#cc-myths .panel-close');
        await page.evaluate(() => document.querySelector('#cc-myths .panel-close').click()); // arranged while the pictures load
        await page.waitForLoadState('load');
        await sleep(400);
        await page.evaluate(() => {
            const bar = document.querySelector('[data-board-bar="finance-credit"]');
            bar.querySelector('.board-menu').showPopover();
            bar.querySelector('.board-menu button').click();
        });
        await sleep(400);
        const short = await page.evaluate(() => {
            const b = document.querySelector('#cc-cards .panel-body');
            return b.scrollHeight - b.clientHeight;
        });
        assert.ok(short <= 0, `the card panel is ${short}px short of its pictures`);
        return errors;
    },
    async "Reset lands on today's default, even after a measure skipped while arranged"(browser) {
        const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
        await ctx.route(
            (url) => !url.href.startsWith(base),
            (r) => r.abort(),
        );
        await ctx.route('**/assets/images/**', async (r) => {
            await sleep(1500);
            r.continue();
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(base + '/financehub.html', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#cc-tools .panel-grip');
        await page.focus('#cc-tools .panel-grip');
        await page.keyboard.press('ArrowDown'); // arranged (and saved) while the pictures load
        assert.ok(await page.evaluate(() => !!localStorage.getItem('board:finance-credit')), 'the move saved nothing, so this case tests nothing');
        await page.waitForLoadState('load');
        await sleep(400);
        await page.evaluate(() =>
            [...document.querySelectorAll('[data-board-bar="finance-credit"] button')].find((b) => b.textContent === 'Reset layout').click(),
        );
        await sleep(400);
        const over = await page.evaluate(() => {
            const b = document.querySelector('#cc-cards .panel-body');
            return b.scrollHeight - b.clientHeight;
        });
        assert.ok(over <= 0, `after Reset the card panel is ${over}px short of its pictures`);
        return errors;
    },
    async 'pictures arriving right after a Reset are measured, and Undo stays on offer'(browser) {
        const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
        await ctx.route(
            (url) => !url.href.startsWith(base),
            (r) => r.abort(),
        );
        await ctx.route('**/assets/images/**', async (r) => {
            await sleep(1500);
            r.continue();
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(base + '/financehub.html', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#cc-tools .panel-grip');
        await page.focus('#cc-tools .panel-grip');
        await page.keyboard.press('ArrowDown');
        await page.evaluate(() =>
            [...document.querySelectorAll('[data-board-bar="finance-credit"] button')].find((b) => b.textContent === 'Reset layout').click(),
        );
        await page.waitForLoadState('load');
        await sleep(400);
        const [over, offer] = await page.evaluate(() => {
            const b = document.querySelector('#cc-cards .panel-body'),
                r = [...document.querySelectorAll('[data-board-bar="finance-credit"] button')].find((x) => /Undo/.test(x.textContent));
            return [b.scrollHeight - b.clientHeight, !!r && !r.hidden];
        });
        assert.ok(over <= 0, `the card panel is ${over}px short of its pictures`);
        assert.equal(offer, true, 'Undo reset went away');
        return errors;
    },
    async 'Finance Hub: pictures arriving mid-drag are measured on every board once the drag ends'(browser) {
        const init = () => {
            window.__reads = {};
            const get = Storage.prototype.getItem;
            Storage.prototype.getItem = function (k) {
                window.__reads[k] = (window.__reads[k] ?? 0) + 1;
                return get.call(this, k);
            };
        };
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html', init });
        const reads = () => page.evaluate(() => Object.fromEntries(Object.entries(window.__reads).filter(([k]) => k.startsWith('board:'))));
        await center(page, 'cc-tools');
        const h = await page.locator('#cc-tools .panel-head').boundingBox();
        await page.mouse.move(h.x + 100, h.y + 20);
        await page.mouse.down();
        await page.mouse.move(h.x + 140, h.y + 60, { steps: 4 });
        assert.ok(await page.evaluate(() => !!document.querySelector('.board.is-arranging')), 'no drag began, so this tests nothing');
        const before = await reads();
        await page.evaluate(() => document.querySelectorAll('.board').forEach((b) => b.dispatchEvent(new Event('load')))); // pictures on every slide
        await sleep(400); // the drag goes on
        assert.deepEqual(await reads(), before, 'a board measured again mid-drag');
        await page.keyboard.press('Escape');
        await page.mouse.up();
        const missed = async () => {
            const after = await reads();
            return Object.keys(before).filter((k) => !(after[k] > before[k]));
        };
        assert.deepEqual(await becomes(missed, []), [], 'boards never measured again');
        return errors;
    },
    async 'a re-measure right after Reset keeps Undo on offer and keyboard focus on it'(browser) {
        const { page, errors } = await open(browser);
        await page.focus('#stack .panel-grip');
        await page.keyboard.press('ArrowRight');
        await page.focus('.board-bar .board-reset');
        await page.keyboard.press('Enter');
        const undo = () =>
            page.evaluate(() => {
                const b = document.activeElement;
                return `${b.tagName}:${b.textContent}:${b.hidden}`;
            });
        assert.equal(await undo(), 'BUTTON:Undo reset:false');
        await page.evaluate(() => document.querySelector('.board').dispatchEvent(new Event('load'))); // a picture arriving
        await sleep(400);
        assert.equal(await undo(), 'BUTTON:Undo reset:false');
        return errors;
    },
    async "a finger resting on a panel (it swells) doesn't measure it bigger"(browser) {
        const { ctx, page, errors } = await open(browser, PHONE, { motion: 'no-preference' }); // easing back takes it 0.2s
        const all = () => page.evaluate(() => [...document.querySelectorAll('.board > .panel')].map((p) => `${p.id} ${p.style.getPropertyValue('--h')}`));
        await steady(page); // what the page settles to on its own first (a loaded machine is still measuring after open)
        const before = await all();
        await center(page, 'signals');
        const h = await page.locator('#signals .panel-head').boundingBox();
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: h.x + 60, y: h.y + 20 }] });
        await sleep(100);
        assert.ok(await page.evaluate(() => !!document.querySelector('.is-holding')), 'the press never started a hold');
        await page.evaluate(() => document.querySelector('.board').dispatchEvent(new Event('load'))); // a picture arriving mid-hold
        await sleep(250);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); // let go before it lifts
        await steady(page);
        assert.deepEqual(await all(), before);
        return errors;
    },
    async 'with scrollbars that take room (Windows), Fit gives a squeezed panel its content, no more and no less'() {
        const classic = inEdit(await chromium.launch({ ...LAUNCH, ignoreDefaultArgs: ['--hide-scrollbars'] }));
        try {
            const { page, errors } = await open(classic, WIDE, { path: '/financehub.html' });
            const bad = [];
            for (const id of ['cc-myths', 'cc-freeze', 'cc-building', 'cc-rewards', 'cc-tools']) {
                await center(page, id);
                await page.focus(`#${id} > .panel-edge[data-dir="se"]`);
                for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowUp'); // squeezed: its body scrolls, with a scrollbar
                const bar = await page.evaluate((id) => {
                    const b = document.querySelector(`#${id} > .panel-body`);
                    return b.offsetWidth > b.clientWidth;
                }, id);
                if (!bar) {
                    bad.push(`${id}: no scrollbar taking room, so it tests nothing`);
                    continue;
                }
                await page.keyboard.press('Enter');
                await sleep(300);
                bad.push(
                    ...(await page.evaluate((id) => {
                        const p = document.getElementById(id),
                            b = p.querySelector('.panel-body'),
                            row = parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                        const capped = +p.style.getPropertyValue('--h') >= Math.floor(innerHeight / row);
                        const kids = [...b.children].filter(
                            (n) => getComputedStyle(n).display !== 'none' && !/absolute|fixed/.test(getComputedStyle(n).position),
                        );
                        const css = getComputedStyle(b),
                            [a, z] = [kids[0], kids.at(-1)];
                        const content =
                            parseFloat(css.paddingTop) +
                            parseFloat(css.paddingBottom) +
                            z.getBoundingClientRect().bottom +
                            parseFloat(getComputedStyle(z).marginBottom) -
                            a.getBoundingClientRect().top +
                            parseFloat(getComputedStyle(a).marginTop);
                        if (b.offsetWidth > b.clientWidth) return [`${id}: a scrollbar stayed`];
                        if (!capped && b.scrollHeight > b.clientHeight) return [`${id}: ${b.scrollHeight - b.clientHeight}px short`];
                        if (b.clientHeight - content >= row) return [`${id}: ${Math.floor((b.clientHeight - content) / row)} spare row(s)`];
                        return [];
                    }, id)),
                );
            }
            assert.deepEqual(bad, []);
            return errors;
        } finally {
            await classic.close();
        }
    },
    async 'measuring again leaves a panel scrolled inside where it was'(browser) {
        // A short window caps The Stack at a screen by default, so it scrolls inside (the default
        // layout re-measures; one a visitor arranged this visit doesn't)
        const { page, errors } = await open(browser, { viewport: { width: 1440, height: 500 } });
        const top = await page.evaluate(() => {
            const b = document.querySelector('#stack .panel-body');
            b.scrollTop = Math.floor((b.scrollHeight - b.clientHeight) / 2);
            return b.scrollTop;
        });
        assert.ok(top > 20, `The Stack barely scrolls (${top}px), so this case tests nothing`);
        await page.evaluate(() => document.querySelector('.board').dispatchEvent(new Event('load'))); // as a picture arriving
        await sleep(400); // past the re-measure
        assert.equal(await page.evaluate(() => document.querySelector('#stack .panel-body').scrollTop), top);
        return errors;
    },
    async "a re-measure leaves Add widget's menu open where it was, focus and all"(browser) {
        const { page, errors } = await open(browser);
        await page.evaluate(() => document.querySelector('#privacy .panel-close').click());
        await page.reload({ waitUntil: 'load' }); // a returning visitor: the save is fitted again as content lands
        await sleep(600);
        await page.locator('.board-bar button', { hasText: 'Add widget' }).click();
        await page.focus('.board-menu button');
        await page.evaluate(() => document.querySelector('.board').dispatchEvent(new Event('load'))); // as a picture arriving
        await sleep(400);
        assert.equal(
            await page.evaluate(() => (document.activeElement.closest('.board-menu') ? document.activeElement.textContent : document.activeElement.tagName)),
            '＋ Privacy & OpSec',
            'focus after the re-measure',
        );
        await page.keyboard.press('Enter');
        await sleep(300);
        assert.equal(await page.evaluate(() => document.getElementById('privacy').hidden), false, 'Enter on it brought nothing back');
        return errors;
    },
    async "a move into the board's edge arranges nothing, so a saved layout is still fitted again once the fonts are in"(browser) {
        const { ctx, page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } });
        const devcore = () =>
            page.evaluate(() => {
                const p = document.getElementById('dev-core'),
                    b = p.querySelector('.panel-body');
                return [+p.style.getPropertyValue('--h'), b.scrollHeight - b.clientHeight <= 1];
            });
        const whole = await devcore();
        await page.focus('#stack .panel-grip');
        await page.keyboard.press('ArrowRight'); // saved: the layout is the visitor's
        let release;
        const held = new Promise((r) => {
            release = r;
        });
        await ctx.route('**/*.woff2', async (r) => {
            await held;
            r.continue();
        }); // the fonts land only after the key press
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.focus('#dev-core .panel-grip');
        assert.equal(await page.evaluate(() => document.fonts.status), 'loading', 'the fonts landed before the move, so this case tests nothing');
        await page.keyboard.press('ArrowLeft'); // Dev Core is at the left edge already: nothing moves, and nothing is saved over
        release();
        await page.evaluate(() => document.fonts.ready);
        await sleep(600);
        assert.deepEqual(await devcore(), whole, 'Dev Core after a reload and a move into the edge: [rows, shows all it holds]');
        return errors;
    },
    async 'with no storage (private mode), an arrangement made this visit holds through a re-measure'(browser) {
        const { page, errors } = await open(browser, WIDE, {
            init: () => {
                Storage.prototype.setItem = () => {
                    throw new DOMException('full', 'QuotaExceededError');
                };
            },
        });
        await page.focus('#stack .panel-grip');
        await page.keyboard.press('ArrowRight');
        const moved = await cells(page, 'stack');
        await page.evaluate(() => document.querySelector('.board').dispatchEvent(new Event('load'))); // as a picture arriving
        await sleep(400);
        assert.deepEqual(await cells(page, 'stack'), moved, 'the move was undone');
        return errors;
    },
    async 'a layout saved on an earlier visit is fitted again once the fonts are in, so a tall panel holds all it did'(browser) {
        const { ctx, page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } });
        const devcore = () =>
            page.evaluate(() => {
                const p = document.getElementById('dev-core'),
                    b = p.querySelector('.panel-body');
                return [+p.style.getPropertyValue('--h'), b.scrollHeight - b.clientHeight <= 1];
            });
        const whole = await devcore();
        assert.deepEqual(whole.slice(1), [true], 'Dev Core scrolls inside at its default');
        await page.focus('#stack .panel-grip');
        await page.keyboard.press('ArrowRight'); // the layout becomes the visitor's, and is saved
        assert.ok(await saved(page));
        // The next visit: its fonts land after the board's first fit, which measured with the fallbacks
        await ctx.route('**/*.woff2', async (r) => {
            await sleep(500);
            r.continue();
        });
        await page.reload({ waitUntil: 'load' });
        await page.evaluate(() => document.fonts.ready);
        await sleep(600);
        assert.deepEqual(await devcore(), whole, 'Dev Core after a reload: [rows, shows all it holds]');
        return errors;
    },
    async 'no default panel body overflows by a pixel, at any width (a scrollbar on Windows)'(browser) {
        const all = [];
        for (const path of ['/nexus.html', '/financehub.html', '/thelounge.html', '/']) {
            const { page, errors } = await open(browser, { viewport: { width: 1920, height: 1000 } }, { path });
            all.push(...errors);
            const over = [];
            for (let width = 1920; width >= 320; width -= 40) {
                await page.setViewportSize({ width, height: 1000 });
                await steady(page);
                over.push(
                    ...(await page.evaluate(
                        (width) =>
                            [...document.querySelectorAll('.board > .panel:not(.panel-media):not([data-scroll]):not(.is-collapsed):not([hidden])')].flatMap(
                                (p) => {
                                    const b = p.querySelector('.panel-body'),
                                        row = parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                                    const capped = +p.style.getPropertyValue('--h') >= Math.floor(innerHeight / row);
                                    return b && !capped && b.scrollHeight > b.clientHeight ? [`${width}px ${p.id} +${b.scrollHeight - b.clientHeight}`] : [];
                                },
                            ),
                        width,
                    )),
                );
            }
            assert.deepEqual(over, [], path);
            await page.context().close();
        }
        return all;
    },
    async "the wide default follows the window's width within the tier"(browser) {
        const { page, errors } = await open(browser, { viewport: { width: 1200, height: 900 } });
        await page.setViewportSize({ width: 1440, height: 900 });
        await steady(page);
        const all = (p) =>
            p.evaluate(() =>
                [...document.querySelectorAll('.board > .panel')].map((p) => `${p.id} ${['x', 'y', 'w', 'h'].map((k) => p.style.getPropertyValue('--' + k))}`),
            );
        const resized = await all(page);
        const fresh = await open(browser, WIDE);
        assert.deepEqual(resized, await all(fresh.page));
        assert.equal(
            await page.evaluate(() => [...document.querySelectorAll('.board-bar button')].some((b) => /Reset|Undo/.test(b.textContent) && !b.hidden)),
            false,
            'Reset shows',
        );
        return [...errors, ...fresh.errors];
    },
    async 'a panel hidden in one tier is still in the others'(browser) {
        const { page, errors } = await open(browser, FOLD);
        await center(page, 'rig');
        await page.click('#rig .panel-close');
        await page.setViewportSize(WIDE.viewport);
        await sleep(400);
        assert.equal(await page.evaluate(() => document.getElementById('rig').hidden), false, 'hidden in the wide layout');
        await page.setViewportSize(FOLD.viewport);
        await sleep(400);
        assert.equal(await page.evaluate(() => document.getElementById('rig').hidden), true, "the mid layout forgot it's hidden");
        return errors;
    },
    async 'Finance Hub: arrow keys during a panel drag stay on the slide'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/financehub.html' });
        await center(page, 'cc-tools');
        const h = await page.locator('#cc-tools .panel-head').boundingBox();
        await page.mouse.move(h.x + 100, h.y + 20);
        await page.mouse.down();
        await page.mouse.move(h.x + 160, h.y + 40, { steps: 4 });
        await page.keyboard.press('ArrowRight');
        await page.mouse.up();
        await sleep(200);
        assert.equal(await page.evaluate(() => document.querySelector('.slide.active-slide').id), 'slide-credit');
        return errors;
    },
    async 'a headless panel marked data-collapsed stays open and breaks nothing'(browser) {
        const init = () =>
            new MutationObserver((_, mo) => {
                const p = document.getElementById('meme-1');
                if (p) {
                    p.dataset.collapsed = '';
                    mo.disconnect();
                }
            }).observe(document, { childList: true, subtree: true });
        const { page, errors } = await open(browser, WIDE, { init });
        assert.equal(await page.evaluate(() => document.getElementById('meme-1').classList.contains('is-collapsed')), false);
        assert.ok(await page.evaluate(() => document.querySelectorAll('.panel-tools').length > 0), 'the board set up');
        return errors;
    },
    async 'collapse to the title bar and back'(browser) {
        const { page, errors } = await open(browser);
        const before = await cells(page, 'rig');
        await page.click('#rig .panel-collapse');
        await sleep(100);
        const shut = await page.evaluate(() => {
            const p = document.getElementById('rig');
            return {
                cls: p.classList.contains('is-collapsed'),
                body: getComputedStyle(p.querySelector('.panel-body')).display,
                aria: p.querySelector('.panel-collapse').getAttribute('aria-expanded'),
            };
        });
        assert.deepEqual(shut, { cls: true, body: 'none', aria: 'false' });
        assert.ok((await cells(page, 'rig'))[3] <= 4, 'only the title bar is left');
        assert.ok(JSON.parse(await saved(page)).items.find((i) => i.id === 'rig').collapsed);
        await page.click('#rig .panel-collapse');
        await sleep(100);
        assert.deepEqual(await cells(page, 'rig'), before);
        assert.equal(await saved(page), null, 'back at the default, nothing is saved');
        return errors;
    },
    async 'every panel head, body and foot lays out after the DOM reorders (moveBefore and size containers)'(browser) {
        const { page, errors } = await open(browser);
        await page.evaluate(() => document.querySelector('#rig .panel-close').click());
        await page.evaluate(() => document.querySelector('.board-menu button').click());
        assert.deepEqual(
            await page.evaluate(() =>
                [...document.querySelectorAll('.panel > :is(.panel-head, .panel-body, .panel-foot)')]
                    .filter((b) => getComputedStyle(b).height === 'auto')
                    .map((b) => `${b.closest('.panel').id} ${b.className}`),
            ),
            [],
        );
        return errors;
    },
    async 'the mid tier: 12 columns, two panels to a row, its own save'(browser) {
        const { page, errors } = await open(browser, FOLD);
        const layout = await page.evaluate(() => ({
            cols: getComputedStyle(document.querySelector('.board')).getPropertyValue('--cols').trim(),
            cells: [...document.querySelectorAll('.panel')].map((p) => ['x', 'y', 'w', 'h'].map((k) => +p.style.getPropertyValue('--' + k))),
        }));
        assert.equal(layout.cols, '12');
        for (const [x, , w] of layout.cells) assert.ok((w === 6 && [1, 7].includes(x)) || (w === 12 && x === 1), `cells ${x},${w}: half the row or all of it`);
        assert.ok(
            layout.cells.some(([x]) => x === 7),
            'two to a row',
        );
        const overlap = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
        layout.cells.forEach((a, i) => layout.cells.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `overlap ${a} / ${b}`)));
        await page.focus('#mobile .panel-grip');
        await page.keyboard.press('ArrowDown');
        assert.ok(await saved(page, 'mid'));
        assert.equal(await saved(page), null, 'the wide save is untouched');
        return errors;
    },
    async 'the phone tier: a full-width stack in reading order'(browser) {
        const { page, errors } = await open(browser, PHONE);
        const c = await page.evaluate(() =>
            [...document.querySelectorAll('.panel')].map((p) => ['x', 'y', 'w', 'h'].map((k) => +p.style.getPropertyValue('--' + k))),
        );
        c.forEach(([x, , w]) => assert.deepEqual([x, w], [1, 6]));
        c.slice(1).forEach(([, y], i) => assert.ok(y >= c[i][1] + c[i][3], 'stacked without overlap'));
        // Twice the air between stacked panels (32px), the panels as wide as before (24px in from the edge)
        const [gap, edge] = await page.evaluate(() => {
            const [a, b] = [...document.querySelectorAll('.panel')].map((p) => p.getBoundingClientRect());
            return [b.top - a.bottom, a.left];
        });
        assert.deepEqual([Math.round(gap), Math.round(edge)], [32, 24]);
        return errors;
    },
    async 'a phone layout saved on the old 4-column grid is set aside; a new save records its grid'(browser) {
        // Every panel saved full width on 4 columns, the first moved down a row
        const { page, errors } = await open(browser, PHONE, {
            init: () => {
                if (localStorage.getItem('seeded')) return;
                localStorage.setItem('seeded', '1');
                const ids = ['dev-core', 'rig', 'meme-1', 'mobile', 'meme-2', 'privacy', 'stack', 'signals', 'meme-3'];
                localStorage.setItem(
                    'board:nexus:phone',
                    JSON.stringify({ v: 2, items: ids.map((id, i) => ({ id, x: 1, y: 3 + i * 20, w: 4, h: 20, hidden: false, collapsed: false })) }),
                );
            },
        });
        const widths = await page.evaluate(() => [...document.querySelectorAll('.board > .panel')].map((p) => +p.style.getPropertyValue('--w')));
        assert.ok(
            widths.every((w) => w === 6),
            `the old save was applied: widths ${widths}`,
        );
        await page.focus('#rig .panel-edge[data-dir="se"]');
        await page.keyboard.press('ArrowLeft');
        const save = JSON.parse(await saved(page, 'phone'));
        assert.equal(save.cols, 6, 'a save without its grid');
        return errors;
    },
    async 'a head keeps its title readable and clear of its tag and tools, at any width'(browser) {
        const all = [];
        for (const opts of [WIDE, FOLD, PHONE, SMALL]) {
            const { page, errors } = await open(browser, opts);
            all.push(...errors);
            const at = `${opts.viewport.width}px`;
            const heads = () =>
                page.evaluate(() =>
                    [...document.querySelectorAll('.panel')].flatMap((p) => {
                        const box = p.getBoundingClientRect(),
                            tools = p.querySelector('.panel-tools').getBoundingClientRect(),
                            out = [];
                        if (tools.left < box.left || tools.right > box.right + 1) out.push(`${p.id}: tools outside`);
                        const h2 = p.querySelector('.panel-head h2')?.getBoundingClientRect();
                        if (!h2) return out;
                        const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
                        if (hit(h2, tools)) out.push(`${p.id}: title under the tools`);
                        const tag = p.querySelector('.panel-tag')?.getBoundingClientRect();
                        if (tag && hit(h2, tag)) out.push(`${p.id}: title under the tag`);
                        if (h2.right > box.right || h2.width < 60) out.push(`${p.id}: title ${Math.round(h2.width)}px wide`);
                        return out;
                    }),
                );
            assert.deepEqual(await heads(), [], at);
            // The narrowest a visitor can make one
            await page.focus('#signals .panel-edge[data-dir="se"]');
            for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
            await frames(page);
            assert.deepEqual(await heads(), [], `${at}, narrowest`);
            // The keyboard's move button shows without reflowing the head
            const size = () =>
                page.evaluate(() => {
                    const h = document.querySelector('#signals .panel-head');
                    return [h.offsetHeight, h.querySelector('h2').offsetWidth];
                });
            const before = await size();
            await page.focus('#signals .panel-grip');
            await frames(page);
            assert.ok((await page.locator('#signals .panel-grip').boundingBox()).width > 20, 'the grip shows on keyboard focus');
            assert.deepEqual(await size(), before, `${at}: focusing the grip reflows the head`);
            await page.context().close();
        }
        return all;
    },
    async "a title starts at the head's edge, with no icon and at any window width"(browser) {
        const all = [];
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts);
            all.push(...errors);
            const indent = await page.evaluate(() => {
                const head = document.querySelector('#mobile .panel-head');
                head.querySelector('.panel-icon').remove();
                const text = document.createRange();
                text.selectNodeContents(head.querySelector('h2'));
                return text.getBoundingClientRect().left - head.getBoundingClientRect().left - parseFloat(getComputedStyle(head).paddingLeft);
            });
            assert.ok(Math.abs(indent) < 1, `${opts.viewport.width}px: title starts ${indent}px in`);
            await page.context().close();
        }
        return all;
    },
    async "a media panel's tools stay clear of its video buttons"(browser) {
        const all = [];
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts);
            all.push(...errors);
            for (const id of await page.evaluate(() => [...document.querySelectorAll('.panel-media')].map((p) => p.id))) {
                await center(page, id);
                const covered = await page.evaluate((id) => {
                    // The buttons main.js gives a video meme, shown as a hover shows them
                    const bar = Object.assign(document.createElement('div'), { className: 'meme-video-controls' });
                    bar.style.cssText = 'opacity: 1; pointer-events: auto; transform: none';
                    bar.append(
                        ...['Play', 'Unmute'].map((t) => Object.assign(document.createElement('button'), { className: 'meme-video-control', textContent: t })),
                    );
                    document.querySelector(`#${id} .random-meme-fixed`).append(bar);
                    return [...bar.children]
                        .filter((b) => {
                            const r = b.getBoundingClientRect();
                            return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== b;
                        })
                        .map((b) => b.textContent);
                }, id);
                assert.deepEqual(covered, [], `${opts.viewport.width}px ${id}: something covers its video buttons`);
            }
            await page.context().close();
        }
        return all;
    },
    async 'a saved layout comes back on reload, collapsed panels and each tier included'(browser) {
        const { page, errors } = await open(browser);
        const rig = await cells(page, 'rig');
        await page.click('#rig .panel-collapse');
        await sleep(100);
        const shut = await cells(page, 'rig');
        await page.focus('#mobile .panel-grip');
        await page.keyboard.press('ArrowRight');
        const mobile = await cells(page, 'mobile');
        await page.reload({ waitUntil: 'load' });
        await sleep(600);
        assert.equal(await page.evaluate(() => document.getElementById('rig').classList.contains('is-collapsed')), true);
        assert.deepEqual(await cells(page, 'rig'), shut, 'still its title bar');
        assert.deepEqual(await cells(page, 'mobile'), mobile);
        await page.click('#rig .panel-collapse');
        await sleep(100);
        assert.deepEqual(await cells(page, 'rig'), rig, 'opens to the height it had');
        await page.setViewportSize(FOLD.viewport);
        await sleep(300);
        await page.focus('#mobile .panel-grip');
        await page.keyboard.press('ArrowDown');
        const mid = await cells(page, 'mobile');
        await page.reload({ waitUntil: 'load' });
        await sleep(600);
        assert.deepEqual(await cells(page, 'mobile'), mid, 'the mid layout comes back');
        return errors;
    },
    async 'collapsing mid-glide carries on from where the panel is'(browser) {
        const { page, errors } = await open(browser, WIDE, { motion: 'no-preference' });
        await page.focus('#mobile .panel-grip');
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
        await sleep(250);
        const jump = await page.evaluate(() => {
            const p = document.getElementById('mobile'),
                before = p.getBoundingClientRect().left;
            p.querySelector('.panel-collapse').click();
            return p.getBoundingClientRect().left - before;
        });
        assert.ok(Math.abs(jump) < 2, `jumped ${jump}px`);
        return errors;
    },
    async 'a collapsed bar is exactly its title bar, and measured again on load'(browser) {
        const { page, errors } = await open(browser, { viewport: { width: 1100, height: 900 } });
        // How far the bar's rows overshoot its head, in rows: [0, 1) is a tight fit
        const slack = () =>
            page.evaluate(() => {
                const p = document.getElementById('rig'),
                    row = parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                const need = p.querySelector('.panel-head').offsetHeight + 2 * parseFloat(getComputedStyle(p).marginTop) + p.offsetHeight - p.clientHeight;
                return (+p.style.getPropertyValue('--h') * row - need) / row;
            });
        await page.focus('#rig .panel-edge[data-dir="se"]');
        for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft'); // narrowest: its open title wraps
        await page.evaluate(() => document.querySelector('#rig .panel-collapse').click());
        await frames(page);
        let s = await slack();
        assert.ok(s >= 0 && s < 1, `collapsed narrow: ${s.toFixed(2)} rows of slack`);
        await page.evaluate(() => {
            // a stale save: the bar recorded far too tall
            const save = JSON.parse(localStorage.getItem('board:nexus'));
            save.items.find((i) => i.id === 'rig').h = 40;
            localStorage.setItem('board:nexus', JSON.stringify(save));
        });
        await page.reload({ waitUntil: 'load' });
        await sleep(600);
        s = await slack();
        assert.ok(s >= 0 && s < 1, `after a stale save: ${s.toFixed(2)} rows of slack`);
        return errors;
    },
    async "content in a panel's head, body and foot can query the panel's width"(browser) {
        const { page, errors } = await open(browser);
        const hits = await page.evaluate(() => {
            document.head.append(
                Object.assign(document.createElement('style'), { textContent: '@container panel (min-width: 1px) { .panel > * > * { --in-panel: 1; } }' }),
            );
            return ['head', 'body', 'foot'].map((part) =>
                getComputedStyle(document.querySelector(`#rig > .panel-${part} > *`))
                    .getPropertyValue('--in-panel')
                    .trim(),
            );
        });
        assert.deepEqual(hits, ['1', '1', '1']);
        return errors;
    },
    async "a headless panel's keyboard grip shows inside the panel, however narrow"(browser) {
        const all = [];
        for (const opts of [SMALL, { viewport: { width: 1100, height: 900 } }]) {
            const { page, errors } = await open(browser, opts);
            all.push(...errors);
            await center(page, 'meme-1');
            await page.focus('#meme-1 .panel-edge[data-dir="se"]');
            for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
            await page.focus('#meme-1 .panel-grip');
            await settled(page.locator('#meme-1 .panel-grip'), false); // it shows through a transition
            const bad = await page.evaluate(() => {
                const g = document.querySelector('#meme-1 .panel-grip').getBoundingClientRect(),
                    p = document.getElementById('meme-1').getBoundingClientRect();
                const top = document.elementFromPoint(g.x + g.width / 2, g.y + g.height / 2);
                return g.width < 20 || g.left < p.left || g.right > p.right || g.top < p.top || g.bottom > p.bottom || !top?.matches('.panel-grip');
            });
            assert.equal(bad, false, `${opts.viewport.width}px: the grip is hidden, outside the panel or covered`);
            await page.context().close();
        }
        return all;
    },
    async 'a collapsed panel holds its whole head, mid-glide and at any width'(browser) {
        const { page, errors } = await open(browser, WIDE, { motion: 'no-preference' });
        const spill = () =>
            page.evaluate(() =>
                [...document.querySelectorAll('.panel.is-collapsed')]
                    .filter((p) => p.querySelector('.panel-head').getBoundingClientRect().bottom > p.getBoundingClientRect().bottom + 1)
                    .map((p) => p.id),
            );
        await center(page, 'privacy');
        await page.focus('#privacy .panel-edge[data-dir="se"]');
        for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowLeft');
        await page.evaluate(() => document.querySelector('#privacy .panel-collapse').click()); // while it still glides
        await sleep(1300);
        assert.deepEqual(await spill(), []);
        for (const width of [1100, 1600]) {
            await page.setViewportSize({ width, height: 900 });
            await sleep(1300);
            assert.deepEqual(await spill(), [], `${width}px`);
        }
        return errors;
    },
    async 'Lounge: a resize let go over the Sandspiel frame ends there, and one let go unseen ends once the capture goes'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
        // Up from the panel's top edge: Sandspiel above is a wall, so the edge stops and the pointer
        // carries on over the game's frame, another page (here an error page, out of process too)
        const resize = async () => {
            // Its top edge low on the screen (short of the edge that scrolls), the frame above it in view
            await page.evaluate(() => scrollBy(0, document.getElementById('interesting').getBoundingClientRect().top - 760));
            await sleep(150);
            const edge = await page.locator('#interesting .panel-edge[data-dir="n"]').boundingBox();
            const frame = await page.locator('#sandspiel iframe').boundingBox();
            const x = edge.x + 40,
                y = edge.y + edge.height / 2,
                to = Math.max(frame.y + 40, Math.min(frame.y + frame.height - 40, y - 300));
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x, y - 6);
            await page.mouse.move(x + 50, to, { steps: 8 });
            assert.ok(to > frame.y && to < frame.y + frame.height, 'the pointer is over the frame');
            assert.equal(await page.evaluate(() => document.querySelector('#interesting').classList.contains('is-resizing')), true, 'the resize began');
            await page.mouse.up();
            await sleep(200);
        };
        await resize();
        assert.equal(await arranging(page), false, 'the resize never ended');
        // A frame that still took the pointer: its release goes unseen, and the capture going lands it
        await page.addStyleTag({ content: 'iframe { pointer-events: auto !important; }' });
        await resize();
        assert.equal(await arranging(page), true, 'the frame let the release through (the case needs one that keeps it)');
        const box = await page.locator('#interesting .panel-body').boundingBox();
        await page.mouse.move(box.x + 20, box.y + 20);
        await sleep(200);
        assert.equal(await arranging(page), false, 'the capture went with no release and left it arranging');
        assert.deepEqual(
            await page.evaluate(() => {
                const p = document.getElementById('interesting');
                return [p.classList.contains('is-resizing'), p.style.width, p.style.height];
            }),
            [false, '', ''],
            'it never landed',
        );
        assert.match(
            await page.evaluate(() => document.querySelector('[data-board-bar="lounge"] [aria-live]').textContent),
            /columns by/,
            'it was put back, not dropped',
        );
        return errors;
    },
    async 'Lounge: Surprise Me skips the links of a panel hidden or collapsed on the board'(browser) {
        const { page, errors } = await open(browser, WIDE, {
            path: '/thelounge.html',
            init: () => {
                window.open = (url) => {
                    (window.__opened ??= []).push(url);
                };
            },
        });
        // Hidden and collapsed: everything but Weird Internet
        for (const id of ['sites-fun', 'sites-mind-bending', 'sites-archives'])
            await page.evaluate((id) => document.querySelector(`#${id} > :is(.panel-head, .panel-grab) .panel-close`).click(), id);
        for (const id of ['sites-stats', 'sites-beer'])
            await page.evaluate((id) => document.querySelector(`#${id} > :is(.panel-head, .panel-grab) .panel-collapse`).click(), id);
        for (let i = 0; i < 40; i++) await page.evaluate(() => document.getElementById('surpriseBtn').click());
        const weird = await page.evaluate(() => [...document.querySelectorAll('#sites-weird .site-link')].map((a) => a.href));
        const opened = await page.evaluate(() => window.__opened);
        assert.equal(opened.length, 40);
        assert.deepEqual(
            opened.filter((u) => !weird.includes(u)),
            [],
            'opened a link from a panel off the board',
        );
        // The category filter's way, on a fresh board: Archives alone, the rest filtered out
        await page.evaluate(() => localStorage.clear());
        await page.reload({ waitUntil: 'load' });
        await sleep(400);
        await page.evaluate(() => document.querySelector('.filter-btn[data-category="archives"]').click());
        for (let i = 0; i < 40; i++) await page.evaluate(() => document.getElementById('surpriseBtn').click());
        const archives = await page.evaluate(() => [...document.querySelectorAll('#sites-archives .site-link')].map((a) => a.href));
        const filtered = await page.evaluate(() => window.__opened);
        assert.equal(filtered.length, 40);
        assert.deepEqual(
            filtered.filter((u) => !archives.includes(u)),
            [],
            'opened a link from a filtered-out category',
        );
        return errors;
    },
    async 'a page that lays out a smaller tier itself gets those cells there, each grown to its content'(browser) {
        const all = [];
        // At the windows the Lounge's and the home page's cells were measured for (a game frame is 60% of a phone's height)
        for (const [opts, tier, path] of ['/thelounge.html', '/'].flatMap((path) => [
            [{ ...FOLD, viewport: { width: 901, height: 700 } }, 'mid', path],
            [{ ...PHONE, viewport: { width: 390, height: 700 } }, 'phone', path],
        ])) {
            const { page, errors } = await open(browser, opts, { path });
            all.push(...errors);
            const off = await page.evaluate(() =>
                [...document.querySelectorAll('.board > .panel')].flatMap((p) => {
                    // Each at its own board's tier: the page's by the window, a board in a panel's by its own width
                    // (a board in a panel at its wide tier was measured at a roomy window: the case above)
                    const tier = { 6: 'phone', 12: 'mid' }[getComputedStyle(p.parentElement).getPropertyValue('--cols').trim()] ?? 'wide';
                    if (tier === 'wide' && p.parentElement.closest('.panel')) return [];
                    const want = (tier === 'wide' ? ['x', 'y', 'w', 'h'].map((k) => p.dataset[k]) : p.dataset[tier].split(' ')).map(Number),
                        got = ['x', 'y', 'w', 'h'].map((k) => +p.style.getPropertyValue('--' + k));
                    return got.join() === want.join() ? [] : [`${p.id} ${want} → ${got}`]; // measured at this width, so exactly
                }),
            );
            const teaser =
                tier === 'mid'
                    ? ['lounge 1,92,12,36 → 1,92,12,9', 'finance 1,131,12,28 → 1,104,12,28']
                    : ['lounge 1,80,6,61 → 1,80,6,10', 'finance 1,145,6,44 → 1,94,6,44'];
            assert.deepEqual(off, path === '/' ? teaser : [], `${path} ${tier}`);
            await page.context().close();
        }
        return all;
    },
    async "Home: each box where it was and as wide, the hero untouched, Let's Vibe landing with room, late work links held, and titles clear of the tools"(
        browser,
    ) {
        const all = [];
        // Frames [left, width] and the hero's title top, as the page before had them
        const was = {
            1440: { socials: [270, 900], box: [136, 1168], hero: 327 },
            901: { socials: [16, 869], box: [32, 837], hero: 197 },
            390: { socials: [8, 374], box: [16, 358], hero: 245 },
        };
        for (const opts of [
            { viewport: { width: 1440, height: 900 } },
            { ...FOLD, viewport: { width: 901, height: 700 } },
            { ...PHONE, viewport: { width: 390, height: 700 } },
        ]) {
            const w = opts.viewport.width;
            const { page, errors } = await open(browser, opts, { path: '/' });
            all.push(...errors);
            const got = await page.evaluate(() => {
                const frame = (id) => {
                    const r = document.getElementById(id).getBoundingClientRect();
                    return [Math.round(r.left), Math.round(r.width)];
                };
                return {
                    socials: frame('socials'),
                    box: ['amazonian', 'lounge', 'finance'].map(frame),
                    hero: Math.round(document.querySelector('.hero h1').getBoundingClientRect().top),
                };
            });
            assert.deepEqual(got, { ...was[w], box: Array(3).fill(was[w].box) }, `${w}px: frames and hero`);
            // Let's Vibe's buttons land each box 4.5rem down
            const lands = [];
            for (const t of ['socials', 'amazonian', 'lounge', 'finance']) {
                await page.evaluate(() => scrollTo(0, 0));
                await page.click('#openctaPopup');
                await page.click(`.ctaPopup-btn[data-target="${t}"]`);
                await page
                    .waitForFunction((t) => Math.abs(document.getElementById(t).getBoundingClientRect().top - 72) < 2, t, { timeout: 10000 })
                    .catch(() => {});
                lands.push(Math.round(await page.evaluate((t) => document.getElementById(t).getBoundingClientRect().top, t)));
            }
            assert.ok(
                lands.every((y) => Math.abs(y - 72) <= 1.5),
                `${w}px: where Let's Vibe lands each box: ${lands}`,
            );
            // Titles: centered where the page centered them (the card always, a box up to 900px), clear of the tools
            const titles = await page.evaluate(() =>
                [...document.querySelectorAll('.board .panel-head > h2')].flatMap((t) => {
                    const p = t.closest('.panel'),
                        pr = p.getBoundingClientRect(),
                        tools = t.parentElement.querySelector('.panel-tools').getBoundingClientRect(),
                        r = document.createRange();
                    r.selectNodeContents(t);
                    const text = r.getBoundingClientRect(),
                        centered = Math.abs(text.left + text.width / 2 - (pr.left + pr.width / 2)) <= 1.5,
                        out = [];
                    if (centered !== (p.id === 'socials' || innerWidth <= 900)) out.push(`${p.id} ${centered ? 'centered' : 'not centered'}`);
                    if (
                        [...r.getClientRects()].some(
                            (l) => l.left < tools.right - 1 && tools.left < l.right - 1 && l.top < tools.bottom - 1 && tools.top < l.bottom - 1,
                        )
                    )
                        out.push(`${p.id} under the tools`);
                    return out;
                }),
            );
            assert.deepEqual(titles, [], `${w}px: titles`);
            await page.context().close();
        }
        // The Amazon work links arrive from the database after the board measured: the box grows to hold them
        const ctx = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
        await ctx.route(
            (url) => !url.href.startsWith(base),
            async (r) => {
                if (!r.request().url().endsWith('/config/worklinks.json')) return r.abort();
                await sleep(800);
                r.fulfill({
                    contentType: 'application/json',
                    body: JSON.stringify({
                        pills: [1, 2, 3, 4].map((i) => ({
                            internal: `https://a.example/${i}`,
                            external: `https://b.example/${i}`,
                            internalText: `Internal ${i} →`,
                            externalText: `External ${i} →`,
                        })),
                    }),
                });
            },
        );
        const page = await ctx.newPage();
        page.on('pageerror', (e) => all.push(e.message));
        await page.goto(base + '/', { waitUntil: 'load' });
        await page.waitForFunction(() => document.querySelectorAll('#workLinks .pillBtn').length === 4);
        await sleep(500);
        assert.equal(
            await page.evaluate(() => {
                const b = document.querySelector('#amazonian > .panel-body');
                return b.scrollHeight - b.clientHeight;
            }),
            0,
            'Amazonian scrolls inside once its links are in',
        );
        // The database unreachable, but only after the fonts are in: the toggle hides and the box shrinks to fit
        const slow = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
        await slow.route(
            (url) => !url.href.startsWith(base),
            async (r) => {
                if (r.request().url().endsWith('/config/worklinks.json')) await sleep(1500);
                r.abort();
            },
        );
        const sp = await slow.newPage();
        sp.on('pageerror', (e) => all.push(e.message));
        await sp.goto(base + '/', { waitUntil: 'load' });
        await sp.waitForFunction(() => getComputedStyle(document.querySelector('.link-toggle-container')).display === 'none', null, { timeout: 10000 });
        await sleep(500);
        assert.ok(
            await sp.evaluate(() => {
                const b = document.querySelector('#amazonian > .panel-body'),
                    z = b.lastElementChild;
                return (
                    b.getBoundingClientRect().bottom - z.getBoundingClientRect().bottom - parseFloat(getComputedStyle(b).paddingBottom) <=
                    parseFloat(getComputedStyle(document.querySelector('.board')).gridAutoRows)
                );
            }),
            'Amazonian keeps a blank band where its hidden toggle was',
        );
        await slow.close();
        // The narrowest phones: nothing in a panel runs sideways (the boxes clipped it before)
        for (const width of [320, 330, 360, 375]) {
            await page.setViewportSize({ width, height: 700 });
            await sleep(300);
            assert.deepEqual(
                await page.evaluate(() =>
                    [...document.querySelectorAll('.board > .panel:not(.panel-media)')]
                        .filter((p) => {
                            const b = p.querySelector('.panel-body');
                            return b.scrollWidth > b.clientWidth + 1;
                        })
                        .map((p) => p.id),
                ),
                [],
                `${width}px: sideways`,
            );
        }
        await ctx.close();
        return all;
    },
    async "Home: at any width a box holds no blank band and keeps its gaps, the promo is a link edge to edge and wraps as it did, the chart isn't cut, the card is 900px, and a title that fits takes one line"(
        browser,
    ) {
        const { ctx, page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } }, { path: '/' });
        // (the work links' fetch fails here, so the toggle hides after the first measure, and says so)
        // The promo's sentence takes as many lines as on the page before (one down to 560px, then two)
        for (const [width, lines] of [1440, 1200, 1100, 1000, 901, 800, 700, 650, 641, 640, 600, 560, 480, 430, 390, 320].map((w) => [w, w >= 560 ? 1 : 2])) {
            await page.setViewportSize({ width, height: 800 });
            await steady(page);
            const got = await page.evaluate(() => {
                const panels = [...document.querySelectorAll('.board[data-board="home"] > .panel')];
                // A body's content end to its bottom edge: under a row (its own board's) means the box, or a block in it, is as tall as what it holds
                const blank = [...document.querySelectorAll('.board > .panel:not(.panel-media)')]
                    .filter((p) => {
                        const b = p.querySelector(':scope > .panel-body'),
                            kids = [...b.children].filter((k) => getComputedStyle(k).position !== 'absolute');
                        const end =
                            Math.max(...kids.map((k) => k.getBoundingClientRect().bottom + parseFloat(getComputedStyle(k).marginBottom))) +
                            parseFloat(getComputedStyle(b).paddingBottom);
                        return b.getBoundingClientRect().bottom - end > parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                    })
                    .map((p) => p.id);
                // The gaps between panels, in rows: the ones their cells give them, at any width
                const tier = innerWidth <= 640 ? 'phone' : innerWidth <= 1080 ? 'mid' : 'wide';
                const cells = (p) => (tier === 'wide' ? ['x', 'y', 'w', 'h'].map((k) => +p.dataset[k]) : p.dataset[tier].split(' ').map(Number));
                const gaps = panels
                    .slice(1)
                    .map((p, i) => {
                        const a = panels[i],
                            s = (q) => ['y', 'h'].map((k) => +q.style.getPropertyValue('--' + k)),
                            [ay, ah] = s(a),
                            [by] = s(p),
                            [, cy, , ch] = cells(a),
                            [, dy] = cells(p);
                        return by - ay - ah - (dy - cy - ch);
                    })
                    .filter(Boolean);
                // Every point of the promo's link is the link
                const link = document.querySelector('.promo-link'),
                    lr = link.getBoundingClientRect(),
                    top = lr.top + scrollY;
                const dead = [
                    [0.5, 0.08],
                    [0.15, 0.08],
                    [0.85, 0.08],
                    [0.5, 0.5],
                ].filter(([fx, fy]) => {
                    scrollTo({ top: top + lr.height * fy - innerHeight / 2, behavior: 'instant' });
                    const r = link.getBoundingClientRect();
                    return !link.contains(document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy));
                });
                const chart = document.querySelector('.btc-chart-widget').getBoundingClientRect(),
                    fb = document.querySelector('#finance > .panel-body').getBoundingClientRect();
                // A title that fits its head's room on one line takes one line
                const wraps = [...document.querySelectorAll('.board .panel-head > h2')]
                    .filter((t) => {
                        const r = document.createRange();
                        r.selectNodeContents(t);
                        const lines = new Set([...r.getClientRects()].map((l) => Math.round(l.top))).size,
                            head = t.parentElement,
                            cs = getComputedStyle(head);
                        t.style.whiteSpace = 'nowrap';
                        const one = r.getBoundingClientRect().width;
                        t.style.removeProperty('white-space');
                        return lines > 1 && one <= head.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
                    })
                    .map((t) => t.closest('.panel').id);
                const said = document.createRange();
                said.selectNodeContents(document.querySelector('.promo-text'));
                return {
                    blank,
                    gaps,
                    dead: dead.length,
                    cut: Math.round(fb.top - chart.top),
                    card: Math.round(document.getElementById('socials').getBoundingClientRect().width),
                    wraps,
                    lines: new Set([...said.getClientRects()].map((l) => Math.round(l.top))).size,
                };
            });
            assert.deepEqual(
                [got.blank, got.gaps, got.dead, got.wraps],
                [[], [], 0, []],
                `${width}px: boxes with a blank band, gaps off their cells', dead spots on the promo, titles wrapped that fit: ${JSON.stringify(got)}`,
            );
            assert.ok(got.cut <= 0, `${width}px: the chart starts ${got.cut}px above its box's body, cut off`);
            if ([1440, 1200, 1000].includes(width)) assert.equal(got.card, 900, `${width}px: the card's width`);
            assert.equal(got.lines, lines, `${width}px: lines the promo's sentence takes`);
        }
        // A weak machine's lean board (and an arranging one) drops the dressed panels' blur
        await page.evaluate(() => document.querySelector('.board').classList.add('is-lean'));
        assert.deepEqual(
            await page.evaluate(() => [...document.querySelectorAll('.home-card, .home-box')].map((p) => getComputedStyle(p).backdropFilter)),
            Array(4).fill('none'),
            'blur on a lean board',
        );
        // Finance made as narrow as a panel gets: its freeze buttons stack, one to a row, and nothing
        // scrolls sideways (at a phone's width too, where shared.css lays them out two across)
        await page.evaluate(() => document.querySelector('.board').classList.remove('is-lean'));
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 800 });
            await sleep(400);
            await page.focus('#finance > .panel-edge[data-dir="se"]');
            for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
            await sleep(300);
            assert.deepEqual(
                await page.evaluate(() => {
                    const b = document.querySelector('#finance > .panel-body');
                    return [getComputedStyle(b.querySelector('.qlBtns')).gridTemplateColumns.split(' ').length, b.scrollWidth - b.clientWidth];
                }),
                [1, 0],
                `${width}px: [freeze buttons across, px it scrolls sideways] in the narrowest Finance`,
            );
        }
        await ctx.close();
        return errors;
    },
    async 'on a tall board a meme keeps its height in a row beside a box, and a panel keeps its gap under the lowest panel above it'(browser) {
        // A beside a list B (which keeps its 24 rows) over C; a box D sharing a meme M's row under C
        const box = (id, cells, px, mark = '') =>
            `<article class="panel" id="${id}" ${cells}${mark}><header class="panel-head"><h2>${id}</h2></header><div class="panel-body"><div style="height: ${px}px"></div></div></article>`;
        const html = `<!doctype html><html><head><link rel="stylesheet" href="/css/shared.css"><link rel="stylesheet" href="/css/board.css"></head><body><main><div class="board" data-board="made" data-tall>
            ${box('A', 'data-x="1" data-y="4" data-w="12" data-h="8"', 400)}${box('B', 'data-x="13" data-y="4" data-w="12" data-h="24"', 2000, ' data-scroll')}
            ${box('C', 'data-x="1" data-y="30" data-w="24" data-h="8"', 100)}${box('D', 'data-x="1" data-y="40" data-w="18" data-h="12"', 60)}
            <figure class="panel panel-media" id="M" data-x="19" data-y="40" data-w="6" data-h="12" aria-label="Meme"><div class="panel-body"></div></figure>
        </div></main><script src="/js/main.js"></script><script src="/js/board.js"></script></body></html>`;
        const { page, errors } = await open(browser, WIDE, {
            path: '/made.html',
            route: [base + '/made.html', (r) => r.fulfill({ contentType: 'text/html', body: html })],
        });
        const [a, b, c, d, m] = await Promise.all(['A', 'B', 'C', 'D', 'M'].map((id) => cells(page, id)));
        // A grows to hold its content and still ends above B, so C stays its 2 rows under B; M keeps its 12 rows and D its row with it
        assert.deepEqual(
            [a[3] > 8 && a[1] + a[3] < 28, b[3], c[1], m[3], d[3], d[1] === m[1]],
            [true, 24, 30, 12, 12, true],
            `A ${a}, B ${b}, C ${c}, D ${d}, M ${m}`,
        );
        return errors;
    },
    async 'a board in a panel: its blocks move within the panel, which holds them, and its tier follows the panel'(browser) {
        const block = (id, cells, px) =>
            `<section class="panel" id="${id}" aria-label="Block ${id}" ${cells}><div class="panel-body"><div style="height: ${px}px"></div></div></section>`;
        const html = `<!doctype html><html><head><link rel="stylesheet" href="/css/shared.css"><link rel="stylesheet" href="/css/board.css"></head><body><main><div class="board" data-board="made" data-surface="clear" data-tall>
            <article class="panel" id="H" data-x="1" data-y="2" data-w="24" data-h="10" style="backdrop-filter: blur(4px)"><header class="panel-head"><h2>Host</h2></header><div class="panel-body">
                <div class="board" data-board="made-in" data-surface="clear" data-tall>${block('A', 'data-x="1" data-y="1" data-w="12" data-h="4"', 60)}${block('B', 'data-x="13" data-y="1" data-w="12" data-h="4"', 60)}</div>
            </div></article>
            <article class="panel" id="O" data-x="1" data-y="13" data-w="24" data-h="6"><header class="panel-head"><h2>Other</h2></header><div class="panel-body"><p>below</p></div></article>
            <section class="panel" id="G" aria-label="Second" data-x="1" data-y="20" data-w="24" data-h="8"><div class="panel-body">
                <div class="board" data-board="made-in-2" data-tall><article class="panel" id="I" data-x="1" data-y="1" data-w="12" data-h="4"><header class="panel-head"><h2>Inner</h2></header><div class="panel-body"><p>held</p></div></article></div>
            </div></section>
        </div></main><div style="height: 150vh"></div><script src="/js/main.js"></script><script src="/js/board.js"></script></body></html>`;
        const { page, errors } = await open(browser, WIDE, {
            path: '/made.html',
            route: [base + '/made.html', (r) => r.fulfill({ contentType: 'text/html', body: html })],
        });
        // The panel holds its board whole, and the panel under it keeps its gap
        const held = () =>
            page.evaluate(() => {
                const h = document.getElementById('H'),
                    b = h.querySelector(':scope > .panel-body'),
                    inner = b.querySelector('.board');
                return {
                    inside: b.scrollHeight - b.clientHeight,
                    blank: Math.round(b.getBoundingClientRect().bottom - inner.getBoundingClientRect().bottom - parseFloat(getComputedStyle(b).paddingBottom)),
                };
            });
        const gap = async () => {
            const [h, o] = [await cells(page, 'H'), await cells(page, 'O')];
            return o[1] - (h[1] + h[3]);
        };
        let got = await held();
        assert.deepEqual([got.inside <= 1, got.blank < 32, await gap()], [true, true, 1], `held at first: ${JSON.stringify(got)}`);
        // Each board's controls are its own: the panel's title, grip and corner aren't its blocks', and the
        // inner board's Reset and Add widget sit with the panel's tools
        assert.deepEqual(
            await page.evaluate(() => [
                document.querySelector('#H > .panel-head .panel-grip').getAttribute('aria-label'),
                document.querySelector('#A > .panel-grab .panel-grip').getAttribute('aria-label'),
                !!document.querySelector('#H > .panel-head > .panel-tools > .board-tools'),
                document.querySelectorAll('.board-bar').length,
            ]),
            ['Move Host with the arrow keys', 'Move Block A with the arrow keys', true, 1],
            'controls',
        );
        // A headless panel is named by its label, not by a block's title inside it
        assert.equal(
            await page.evaluate(() => document.querySelector('#G > .panel-grab .panel-grip').getAttribute('aria-label')),
            'Move Second with the arrow keys',
            "a headless host's grip",
        );
        // Pointed at, the panel shows its tools and corner, not its blocks'
        await page.mouse.move(
            ...(await page
                .locator('#H > .panel-head')
                .boundingBox()
                .then((b) => [b.x + 200, b.y + 10])),
        );
        await sleep(400);
        assert.deepEqual(
            await page.evaluate(() =>
                [
                    '#H > .panel-head > .panel-tools',
                    '#H > .panel-edge[data-dir="se"]',
                    '#A > .panel-grab > .panel-tools',
                    '#A > .panel-edge[data-dir="se"]',
                ].map((q) => getComputedStyle(document.querySelector(q)).opacity),
            ),
            ['1', '1', '0', '0'],
            'tools shown pointing at the panel',
        );
        // A block carried stays under the pointer, the page scrolled under it too; dropped lower, the panel grows to hold it
        const g = await page.locator('#A > .panel-grab').boundingBox(),
            x = g.x + g.width - 20, // the tools sit at its left end
            y = g.y + g.height / 2;
        const a0 = await page.locator('#A').boundingBox();
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 6, y + 6);
        await page.mouse.move(x + 10, y + 260, { steps: 8 });
        assert.equal(
            await page.evaluate(() => {
                scrollBy({ top: 60, behavior: 'instant' });
                return scrollY;
            }),
            60,
            'the page scrolled under the carried block',
        );
        await page.mouse.move(x + 10, y + 262);
        await frames(page);
        const a1 = await page.evaluate(() => {
            const r = document.getElementById('A').getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        assert.deepEqual(
            [Math.abs(a1.x - (a0.x + a0.width / 2 + 10)) < 6, Math.abs(a1.y - (a0.y + a0.height / 2 + 262)) < 6],
            [true, true],
            `carried block under the pointer ${JSON.stringify([a0, a1])}`,
        );
        await page.mouse.up();
        await sleep(500);
        got = await held();
        const a = await cells(page, 'A');
        assert.deepEqual(
            [
                a[0],
                a[1] > 4,
                got.inside <= 1,
                got.blank < 32,
                await gap(),
                !!(await page.evaluate(() => localStorage.getItem('board:made-in'))),
                await page.evaluate(() => !document.querySelector('#H .board-tools button:nth-of-type(2)').hidden),
            ],
            [1, true, true, true, 1, true, true],
            `dropped lower: A ${a}, ${JSON.stringify(got)}`,
        );
        // Its own Reset puts the blocks back, and the panel holds them as they were
        await page.click('#H .board-tools button:nth-of-type(2)', { force: true });
        await sleep(500);
        got = await held();
        assert.deepEqual([await cells(page, 'A'), got.inside <= 1, got.blank < 32], [[1, 1, 12, 4], true, true], `reset: ${JSON.stringify(got)}`);
        // Its panel without a blur (a lean board drops it), so the window places a carried block: it stays under the pointer as the page scrolls
        await page.evaluate(() => {
            document.getElementById('H').style.backdropFilter = 'none';
            scrollTo({ top: 0, behavior: 'instant' });
        });
        {
            const g = await page.locator('#A > .panel-grab').boundingBox(),
                x = g.x + g.width - 20,
                y = g.y + g.height / 2,
                a0 = await page.locator('#A').boundingBox();
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 6, y + 6);
            await page.mouse.move(x + 10, y + 260, { steps: 8 });
            await page.evaluate(() => scrollBy({ top: 60, behavior: 'instant' }));
            await page.mouse.move(x + 10, y + 262);
            await frames(page);
            const a1 = await page.evaluate(() => {
                const r = document.getElementById('A').getBoundingClientRect();
                return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
            });
            await page.keyboard.press('Escape');
            await page.mouse.up();
            await sleep(300);
            assert.deepEqual(
                [Math.abs(a1.x - (a0.x + a0.width / 2 + 10)) < 6, Math.abs(a1.y - (a0.y + a0.height / 2 + 262)) < 6, await cells(page, 'A')],
                [true, true, [1, 1, 12, 4]],
                `carried in a panel with no blur ${JSON.stringify([a0, a1])}`,
            );
            await page.evaluate(() => {
                document.getElementById('H').style.backdropFilter = 'blur(4px)';
                scrollTo({ top: 0, behavior: 'instant' });
            });
        }
        // A block hidden comes back from the panel's ＋
        await page.click('#B > .panel-grab .panel-close', { force: true });
        await sleep(300);
        assert.ok(await page.evaluate(() => document.getElementById('B').hidden), 'B hidden by its ✕');
        await page.click('#H .board-tools button:nth-of-type(1)', { force: true });
        assert.ok(await page.evaluate(() => document.getElementById('made-in-menu').matches(':popover-open')), "the panel's ＋ opens its menu");
        // Its items are the menu's, not the panel's tool squares, and a press in the menu is no grab of the panel
        const item = await page.evaluate(() => {
            const b = document.querySelector('#made-in-menu button');
            return [b.offsetWidth, b.scrollWidth <= b.clientWidth];
        });
        const mb = await page.locator('#made-in-menu').boundingBox(),
            h0 = await cells(page, 'H');
        const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [mb.x + mb.width / 2, mb.y + 2]);
        await page.mouse.move(mb.x + mb.width / 2, mb.y + 2); // its padding, above its first item
        await page.mouse.down();
        await page.mouse.move(mb.x + mb.width / 2 + 200, mb.y + 202, { steps: 5 });
        await page.mouse.up();
        await sleep(300);
        assert.deepEqual(
            [item[0] > 60, item[1], hit, await cells(page, 'H')],
            [true, true, 'made-in-menu', h0],
            `the menu: [its item ${item[0]}px wide, its label whole, pressed in its padding, the panel where it was]`,
        );
        if (!(await page.evaluate(() => document.getElementById('made-in-menu').matches(':popover-open'))))
            await page.click('#H .board-tools button:nth-of-type(1)', { force: true }); // let go outside it, it closed
        await page.click('#made-in-menu button', { force: true });
        await sleep(400);
        assert.deepEqual(
            [
                await page.evaluate(() => document.getElementById('B').hidden),
                await cells(page, 'B'),
                await page.evaluate(() => document.querySelector('#H .board-tools button:nth-of-type(2)').hidden),
            ],
            [false, [13, 1, 12, 4], true],
            'B hidden and added back: [hidden, its cells, the ↺ hidden at the default]',
        );
        // Narrowed to half the board (a 700px body) by keys, the panel's board is a mid tier's, 12 columns.
        // Its blocks arranged there, the panel narrowed to a third (470px) by its edge: the resize goes
        // through, and the board is a phone's, 6 columns, its blocks stacked full width
        const inner = () => page.evaluate(() => getComputedStyle(document.querySelector('#H .board')).getPropertyValue('--cols').trim());
        await page.focus('#H > .panel-edge[data-dir="se"]');
        for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
        await sleep(600);
        assert.equal(await inner(), '12', "half: the inner board's columns");
        await page.focus('#A > .panel-grab .panel-grip');
        await page.keyboard.press('ArrowDown');
        await sleep(400);
        const e = await page.locator('#H > .panel-edge[data-dir="e"]').boundingBox(),
            cw = await page.evaluate(() => document.querySelector('.board').clientWidth / 24);
        await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
        await page.mouse.down();
        await page.mouse.move(e.x + e.width / 2 - 4 * cw, e.y + e.height / 2, { steps: 10 });
        await sleep(300); // the inner board has crossed into the phone tier under the pointer
        await page.mouse.up();
        await sleep(600);
        assert.equal((await cells(page, 'H'))[2], 8, "the panel resized across its board's tiers");
        got = await held();
        const [ia, ib] = [await cells(page, 'A'), await cells(page, 'B')];
        assert.deepEqual(
            [
                await page.evaluate(() => getComputedStyle(document.querySelector('#H .board')).getPropertyValue('--cols').trim()),
                ia[2],
                ib[2],
                ib[1] > ia[1],
                got.inside <= 1,
            ],
            ['6', 6, 6, true, true],
            `narrowed: A ${ia}, B ${ib}, ${JSON.stringify(got)}`,
        );
        return errors;
    },
    async "a box its page fills after the first measure grows to hold it: the Lounge's Discord roster"(browser) {
        const all = [];
        const roster = {
            name: 'Doshus',
            presence_count: 40,
            members: Array.from({ length: 40 }, (_, i) => ({ username: `u${i}`, avatar_url: `${base}/doshusfavi.ico`, status: 'online' })),
        };
        const reply = async (r) => {
            await sleep(900);
            r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(roster) });
        };
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts, { path: '/thelounge.html', route: ['https://discord.com/api/guilds/**', reply] });
            all.push(...errors);
            let past;
            const holds = async () => {
                const [shown, scrolls] = await page.evaluate(() => {
                    const b = document.querySelector('#discord .panel-body');
                    return [b.querySelectorAll('.discord-member').length, b.scrollHeight - b.clientHeight];
                });
                past = scrolls;
                return [shown, scrolls <= 1];
            };
            assert.deepEqual(
                await becomes(holds, [12, true]),
                [12, true],
                `${opts.viewport.width}px: [avatars shown, nothing scrolls inside] (scrolls ${past}px)`,
            );
            await page.context().close();
        }
        return all;
    },
    async 'on a tall board a box keeps holding what it holds: keys at full motion, a side drag that snaps, a top edge narrowing it at the top'(browser) {
        const all = [];
        // Narrowed and widened again by keys as fast as a held key repeats, gliding: back where it started
        {
            const { page, errors } = await open(browser, WIDE, { path: '/', motion: 'no-preference' });
            all.push(...errors);
            await center(page, 'amazonian');
            await page.focus('#amazonian > .panel-edge[data-dir="se"]');
            for (const [key, n] of [
                ['ArrowLeft', 8],
                ['ArrowRight', 11],
            ])
                for (let i = 0; i < n; i++) {
                    await page.keyboard.press(key);
                    await sleep(30);
                }
            await sleep(1600);
            assert.deepEqual(await cells(page, 'amazonian'), [1, 71, 24, 17], 'Amazonian narrowed and widened by keys, gliding');
            // Collapsed, its ▾ turns as it did: measuring it lands only what can change a size
            await page.click('#amazonian > .panel-head .panel-collapse', { force: true });
            assert.ok(
                await page.evaluate(() =>
                    document
                        .querySelector('#amazonian > .panel-head .panel-collapse')
                        .getAnimations()
                        .some((a) => a.transitionProperty === 'rotate' && a.playState === 'running'),
                ),
                'the ▾ turning as it collapses',
            );
            await page.context().close();
        }
        // Dragged narrower by its side edge, the Lounge box lands as tall as it holds at the width it snaps to
        {
            const { page, errors } = await open(browser, WIDE, { path: '/' });
            all.push(...errors);
            const slack = [];
            for (const dx of [-300, -420, -540, -660, -780]) {
                await page.evaluate(() => localStorage.clear());
                await page.reload();
                await page.evaluate(() => document.fonts.ready);
                await sleep(600);
                await center(page, 'lounge');
                const e = await page.locator('#lounge > .panel-edge[data-dir="e"]').boundingBox();
                await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
                await page.mouse.down();
                await page.mouse.move(e.x + e.width / 2 + dx, e.y + e.height / 2, { steps: 10 });
                await page.mouse.up();
                await sleep(500);
                slack.push(
                    await page.evaluate(() => {
                        const p = document.getElementById('lounge'),
                            b = p.querySelector(':scope > .panel-body'),
                            row = parseFloat(getComputedStyle(p.parentElement).gridAutoRows);
                        const end =
                            Math.max(...[...b.children].map((k) => k.getBoundingClientRect().bottom + parseFloat(getComputedStyle(k).marginBottom))) +
                            parseFloat(getComputedStyle(b).paddingBottom);
                        return b.getBoundingClientRect().bottom - end >= row || b.scrollHeight - b.clientHeight > 1
                            ? `${p.style.getPropertyValue('--w')} wide: ${Math.round(b.getBoundingClientRect().bottom - end)}px below, ${b.scrollHeight - b.clientHeight}px inside`
                            : 0;
                    }),
                );
            }
            assert.deepEqual(slack.filter(Boolean), [], 'the Lounge box narrowed by its side edge');
            await page.context().close();
        }
        // A save from before that fix, holding a panel above the board, loads with the panel on it
        {
            const { page, errors } = await open(browser, WIDE, {
                path: '/thelounge.html',
                init: () => {
                    try {
                        if (!sessionStorage.getItem('seeded')) {
                            sessionStorage.setItem('seeded', '1');
                            localStorage.setItem('board:lounge', JSON.stringify({ v: 2, cols: 24, items: [{ id: 'picks', x: 1, y: -10, w: 12, h: 34 }] }));
                        }
                    } catch {}
                },
            });
            all.push(...errors);
            assert.ok((await cells(page, 'picks'))[1] >= 1, `a saved row above the board: ${await cells(page, 'picks')}`);
            await page.context().close();
        }
        // A top corner narrowing a panel near the board's top: the panel grows down, never above row 1, and saves that
        {
            const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
            all.push(...errors);
            await center(page, 'picks');
            const e = await page.locator('#picks > .panel-edge[data-dir="ne"]').boundingBox();
            await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
            await page.mouse.down();
            await page.mouse.move(e.x + e.width / 2 - 700, e.y + e.height / 2 + 40, { steps: 10 });
            await page.mouse.up();
            await sleep(500);
            const got = await cells(page, 'picks'),
                kept = await page.evaluate(() => JSON.parse(localStorage.getItem('board:lounge')).items.find((i) => i.id === 'picks').y);
            await page.reload();
            await sleep(800);
            assert.deepEqual(
                [got[1] >= 1, kept >= 1, (await cells(page, 'picks'))[1] >= 1],
                [true, true, true],
                `picks narrowed from its top corner: ${got}, saved at row ${kept}`,
            );
            await page.context().close();
        }
        return all;
    },
    async "Home: the Finance box's blocks sit where its content did, and move within it"(browser) {
        const all = [];
        // Tops of what each block holds, from the box's content edge, on the page before (its chart rose 11px past it; stacked, 16)
        const was = { 1440: [0, -11, 277, 597], 901: [0, -11, 277, 597], 390: [291, -16, 756, 1037] };
        // Each read where it would sit at its block's top: a block holds what it holds in its middle, in the room its rows round up to
        const tops = (page) =>
            page.evaluate(() => {
                const b = document.querySelector('#finance > .panel-body'),
                    top = b.getBoundingClientRect().top + parseFloat(getComputedStyle(b).paddingTop);
                const lift = (n) => {
                    const body = n.closest('.panel-body'),
                        k = [...body.children].find((c) => c.checkVisibility() && getComputedStyle(c).position !== 'absolute');
                    return (
                        k.getBoundingClientRect().top -
                        parseFloat(getComputedStyle(k).marginTop) -
                        body.getBoundingClientRect().top -
                        parseFloat(getComputedStyle(body).paddingTop)
                    );
                };
                return ['#fin-intro p', '.btc-chart-widget', '.credit-card-carousel', '.quickLinks'].map((q) => {
                    const n = document.querySelector(q);
                    return Math.round(n.getBoundingClientRect().top - top - lift(n));
                });
            });
        for (const opts of [
            { viewport: { width: 1440, height: 900 } },
            { ...FOLD, viewport: { width: 901, height: 700 } },
            { ...PHONE, viewport: { width: 390, height: 700 } },
        ]) {
            const { page, errors } = await open(browser, opts, { path: '/' });
            all.push(...errors);
            const got = await tops(page),
                w = opts.viewport.width;
            assert.deepEqual(
                got.map((t, i) => Math.abs(t - was[w][i]) <= 16),
                [true, true, true, true],
                `${w}px: tops of the intro, chart, cards and freeze buttons ${got} (was ${was[w]})`,
            );
            // The chart as wide as it was (40% of the box beside the links; the box's width stacked), the first two links side by side as they were
            const look = await page.evaluate(() => {
                const c = document.querySelector('.btc-chart-widget').getBoundingClientRect().width,
                    [a, b] = [...document.querySelectorAll('#fin-intro .button-group > a')].map((x) => x.getBoundingClientRect().top);
                return [Math.round(c), a === b];
            });
            assert.deepEqual(
                [Math.abs(look[0] - { 1440: 466, 901: 334, 390: 308 }[w]) <= 24, look[1] || w === 390],
                [true, true],
                `${w}px: [chart width ${look[0]}, links side by side]`,
            );
            // In the box's accent, as before (a board in a panel takes its panel's)
            assert.equal(
                await page.evaluate(() => getComputedStyle(document.querySelector('#fin-freeze .qlBtn')).borderColor),
                await page.evaluate(() => {
                    const b = document.createElement('a');
                    b.className = 'qlBtn';
                    const q = document.createElement('div');
                    q.className = 'qlBtns';
                    q.append(b);
                    document.querySelector('#finance > .panel-body').append(q);
                    const c = getComputedStyle(b).borderColor;
                    q.remove();
                    return c;
                }),
                `${w}px: the freeze buttons' color`,
            );
            await page.context().close();
        }
        // Carried by its strip, the chart goes to the box's left; the box holds its blocks, the move is saved for the next visit
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        all.push(...errors);
        await center(page, 'finance');
        const cw = await page.evaluate(() => document.querySelector('#finance .board').clientWidth / 24);
        await drag(page, '#fin-chart > .panel-grab', -14 * cw, 0);
        await sleep(400);
        const held = () =>
            page.evaluate(() => {
                const b = document.querySelector('#finance > .panel-body');
                return b.scrollHeight - b.clientHeight;
            });
        assert.deepEqual(
            [(await cells(page, 'fin-chart'))[0], (await held()) <= 1, !!(await page.evaluate(() => localStorage.getItem('board:home-finance')))],
            [1, true, true],
            `chart carried left: ${await cells(page, 'fin-chart')}`,
        );
        await page.reload();
        await page.evaluate(() => document.fonts.ready);
        await sleep(600);
        assert.deepEqual([(await cells(page, 'fin-chart'))[0], (await held()) <= 1], [1, true], 'after a reload');
        // Narrowed past 770.5px of box by its edge, the blocks it had stay in view, fitted into the
        // stacking grid, until it's let go (the chart was 2px wide in the old cells)
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await sleep(600);
        await center(page, 'finance');
        {
            const e = await page.locator('#finance > .panel-edge[data-dir="e"]').boundingBox();
            await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
            await page.mouse.down();
            await page.mouse.move(e.x + e.width / 2 - 500, e.y + e.height / 2, { steps: 10 });
            await sleep(400);
            const chart = await page.evaluate(() => Math.round(document.getElementById('fin-chart').getBoundingClientRect().width));
            await page.keyboard.press('Escape');
            await page.mouse.up();
            assert.ok(chart > 100, `the chart ${chart}px wide mid-drag past 770.5px of box`);
        }
        // Narrowed past 770.5px of box, its blocks stack, the chart on top, as the box's content did
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await sleep(600);
        await page.focus('#finance > .panel-edge[data-dir="se"]');
        for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft');
        await sleep(800);
        const stack = await page.evaluate(() =>
            ['fin-chart', 'fin-intro', 'fin-cards', 'fin-freeze'].map((id) => +document.getElementById(id).style.getPropertyValue('--y')),
        );
        assert.deepEqual(
            [
                stack.every((y, i) => !i || y > stack[i - 1]),
                await page.evaluate(() => getComputedStyle(document.querySelector('#finance .board')).getPropertyValue('--cols').trim()),
                (await held()) <= 1,
            ],
            [true, '12', true],
            `narrowed: rows ${stack}`,
        );
        await page.context().close();
        // Windows swept across the box's tiers: no ResizeObserver loop (the inner board read its tier
        // inside the observer's pass), no width written on the inner board (it restyled every block), and
        // the card's rows right the frame the page crosses into the mid tier (measured at the new width)
        {
            const { page: sw, errors: swe } = await open(
                browser,
                { viewport: { width: 1200, height: 900 } },
                {
                    path: '/',
                    init: () => {
                        window.__loops = 0;
                        addEventListener('error', (e) => {
                            if (/ResizeObserver/.test(e.message)) window.__loops++;
                        });
                    },
                },
            );
            all.push(...swe);
            const settledH = async () => {
                await sleep(700);
                return (await cells(sw, 'socials'))[3];
            };
            await sw.setViewportSize({ width: 1000, height: 900 });
            await frames(sw);
            const first = (await cells(sw, 'socials'))[3];
            assert.equal(first, await settledH(), "the card's rows the frame the page crosses into the mid tier");
            for (const width of [920, 900, 880, 860, 700, 560, 540, 520, 480, 900, 1440]) {
                await sw.setViewportSize({ width, height: 900 });
                await frames(sw);
                await sleep(120);
            }
            assert.deepEqual(
                [
                    await sw.evaluate(() => window.__loops),
                    await sw.evaluate(() => document.querySelector('#finance .board').style.getPropertyValue('--board-w')),
                ],
                [0, ''],
                "[ResizeObserver loops, the inner board's own --board-w]",
            );
            await sw.context().close();
        }
        return all.concat(errors);
    },
    async 'Home: the Lounge teaser stays editable, fits when narrowed and ignores the old five-block layout'(browser) {
        const { page, errors } = await open(browser, WIDE, {
            path: '/',
            init: () => localStorage.setItem('board:home-lounge', JSON.stringify({ v: 2, cols: 24, items: [{ id: 'lg-links', x: 1, y: 53, w: 24, h: 5 }] })),
        });
        await center(page, 'lounge');
        const held = () => page.locator('#lounge > .panel-body').evaluate((b) => b.scrollHeight - b.clientHeight);
        const start = await cells(page, 'lg-links');
        assert.deepEqual(start, [1, 5, 24, 4]);
        await drag(page, '#lg-links > .panel-dots', 0, 64);
        const moved = await cells(page, 'lg-links');
        assert.ok(moved[1] > start[1]);
        assert.ok(await page.evaluate(() => localStorage.getItem('board:home-lounge-teaser')));
        assert.ok((await held()) <= 1);
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await sleep(600);
        await page.focus('#lounge > .panel-edge[data-dir="se"]');
        for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft');
        await sleep(800);
        const stack = await page.evaluate(() => ['lg-intro', 'lg-links'].map((id) => +document.getElementById(id).style.getPropertyValue('--y')));
        assert.deepEqual(
            [
                stack.every((y, i) => !i || y > stack[i - 1]),
                await page.evaluate(() => getComputedStyle(document.querySelector('#lounge .board')).getPropertyValue('--cols').trim()),
                (await held()) <= 1,
            ],
            [true, '12', true],
            `narrowed: rows ${stack}`,
        );
        return errors;
    },
    async 'Home showcase: native fallback, deferred media, controls, wheel boundaries and focus restoration'(browser) {
        const spotify = [],
            pending = [];
        const { page, errors } = await open(browser, WIDE, {
            init: () =>
                document.addEventListener('DOMContentLoaded', () => {
                    const button = document.createElement('button'),
                        fixture = document.createElement('template');
                    button.dataset.showcase = fixture.id = 'other-chapters';
                    button.dataset.accent = 'crypto';
                    button.textContent = 'Other';
                    fixture.dataset.title = 'Other';
                    const chapter = document.createElement('section');
                    chapter.textContent = 'Fixture chapter';
                    fixture.content.append(chapter);
                    document.body.append(button, fixture);
                }),
            path: '/',
            browse: true,
            route: [
                (url) => url.hostname === 'open.spotify.com' || url.pathname.endsWith('/meme-list.json'),
                (r) => {
                    if (r.request().url().endsWith('/meme-list.json')) {
                        pending.push(r);
                        return;
                    }
                    spotify.push(r.request().url());
                    return r.fulfill({ contentType: 'text/html', body: 'Spotify fixture' });
                },
            ],
        });
        const trigger = page.locator('#lg-links a'),
            dialog = page.locator('dialog.showcase'),
            track = dialog.locator('.showcase-track');
        const at = async (i) =>
            page.waitForFunction(
                (i) => {
                    const t = document.querySelector('.showcase-track');
                    return Math.abs(t.scrollLeft - i * t.clientWidth) < 2 && Math.abs(document.querySelector('.showcase progress').value - i / 2) < 0.01;
                },
                i,
                { timeout: 4000 },
            );
        await center(page, 'lounge');
        const y = await page.evaluate(() => scrollY);
        assert.ok(y > 0);
        assert.equal(await trigger.getAttribute('href'), '/thelounge');
        assert.equal(await page.locator('#spotify-embed').count(), 0);
        assert.deepEqual(spotify, []);
        assert.equal(pending.length, 0);
        // Observe whether enhancement cancelled the default, then prevent real navigation in this probe.
        const intercepted = (opts) =>
            trigger.evaluate((a, opts) => {
                let handled;
                a.addEventListener(
                    'click',
                    (e) => {
                        handled = e.defaultPrevented;
                        e.preventDefault();
                    },
                    { once: true },
                );
                a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...opts }));
                return handled;
            }, opts);
        for (const mods of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])
            assert.equal(await intercepted(mods), false);
        await page.locator('.board-edit').click();
        assert.equal(await intercepted({}), false);
        assert.equal(await dialog.isVisible(), false);
        await page.locator('.board-edit').click();
        await center(page, 'lounge');
        await Promise.all([page.waitForResponse((r) => new URL(r.url()).hostname === 'open.spotify.com', { timeout: 4000 }), trigger.click()]);
        await dialog.locator('iframe').waitFor({ state: 'attached' });
        assert.equal(spotify.length, 1);
        assert.equal(await dialog.locator('header a').getAttribute('href'), base + '/thelounge');
        assert.ok(
            await dialog.evaluate(
                (d) =>
                    d.matches(':modal') &&
                    d.contains(document.activeElement) &&
                    getComputedStyle(d).getPropertyValue('--accent') ===
                        getComputedStyle(document.querySelector('[data-showcase]')).getPropertyValue('--accent'),
            ),
        );
        assert.deepEqual(await track.locator('h2').allTextContents(), ['Overview & Picks', 'Spotify & Memes', 'Interesting Sites']);
        const wheel = (selector, deltaY) =>
            dialog
                .locator(selector)
                .first()
                .evaluate((el, deltaY) => el.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })), deltaY);
        for (const sel of ['header', 'nav button', 'iframe', '.button-group a']) assert.ok(await wheel(sel, 100));
        await at(0);
        const box = await track.boundingBox();
        await page.mouse.move(box.x + 30, box.y + 30);
        await page.mouse.wheel(0, box.width * 0.45);
        await page.waitForFunction(() => document.querySelector('.showcase-track').scrollLeft > 100, null, { timeout: 3000 });
        await page.keyboard.press('ArrowRight');
        await at(1);
        await page.keyboard.press('ArrowRight');
        await at(2);
        await page.keyboard.press('ArrowLeft');
        await at(1);
        await dialog.getByRole('button', { name: 'Previous chapter' }).click();
        await at(0);
        await dialog.getByRole('button', { name: 'Next chapter' }).click();
        await at(1);
        for (const how of ['Escape', 'Back']) {
            // Native focus restoration precedes the queued close event that unloads the iframe.
            await dialog.evaluate((d) => {
                window.__closed = new Promise((resolve) => d.addEventListener('close', () => resolve(true), { once: true }));
            });
            if (how === 'Escape') await page.keyboard.press('Escape');
            else await dialog.locator('header button').click();
            await page.evaluate(() => window.__closed);
            await page.waitForFunction((y) => document.activeElement === document.querySelector('#lg-links a') && scrollY === y, y, { timeout: 3000 });
            assert.equal(await dialog.isVisible(), false);
            assert.equal(await dialog.locator('iframe').getAttribute('src'), null);
            if (how === 'Escape') {
                const other = page.locator('button[data-showcase]');
                await other.evaluate((b) => b.click());
                assert.equal(await track.innerText(), 'Fixture chapter');
                assert.ok(await dialog.locator('header a').isHidden());
                assert.equal(await dialog.locator('header a').getAttribute('href'), null);
                assert.ok(
                    await other.evaluate(
                        (b) =>
                            getComputedStyle(b).getPropertyValue('--accent') ===
                            getComputedStyle(document.querySelector('dialog.showcase')).getPropertyValue('--accent'),
                    ),
                );
                // Finish the first meme request while another template is using the shell.
                const webm = fs.readdirSync(path.join(__dirname, '..', 'public', 'assets', 'memes')).find((f) => f.endsWith('.webm'));
                await pending[0].fulfill({ json: [`/assets/memes/${webm}`] });
                const controls = await page.waitForSelector('[hidden] .meme-video-controls', { state: 'attached', timeout: 5000 });
                assert.equal(await track.innerText(), 'Fixture chapter');
                await dialog.locator('header button').click();
                await page.waitForFunction(() => document.activeElement === document.querySelector('button[data-showcase]'), null, { timeout: 3000 });
                await Promise.all([page.waitForResponse((r) => new URL(r.url()).hostname === 'open.spotify.com', { timeout: 4000 }), trigger.click()]);
                await at(0);
                assert.equal(await track.locator('h2').first().innerText(), 'Overview & Picks');
                assert.ok(await dialog.locator('header a').isVisible());
                assert.equal(pending.length, 1, 'reopening while the meme list loads reuses that request');
                assert.ok(await controls.evaluate((el) => document.querySelector('.showcase-track .meme-video-controls') === el));
            }
        }
        const fallback = await open(browser, { ...PHONE, javaScriptEnabled: false }, { path: '/', browse: true });
        await fallback.page.locator('#lg-links a').click({ timeout: 4000 });
        assert.equal(new URL(fallback.page.url()).pathname, '/thelounge');
        return errors.concat(fallback.errors);
    },
    async 'Home showcase: touch swipe, vertical chapter scroll and responsive site cards'(browser) {
        const { ctx, page, errors } = await open(browser, PHONE, { path: '/', browse: true });
        await page.locator('#lg-links a').tap();
        const track = page.locator('.showcase-track'),
            bounds = await track.boundingBox();
        const cdp = await ctx.newCDPSession(page);
        const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y: bounds.y + 40 }] : [] });
        await touch('touchStart', 330);
        for (let x = 305; x >= 30; x -= 25) {
            await touch('touchMove', x);
            await sleep(32);
        }
        await touch('touchEnd');
        await page.waitForFunction(
            () => {
                const t = document.querySelector('.showcase-track');
                return Math.abs(t.scrollLeft - t.clientWidth) < 2;
            },
            null,
            { timeout: 4000 },
        );
        const media = track.locator('section').nth(1);
        assert.ok(
            await media.evaluate(
                (el) => el.scrollHeight > el.clientHeight && el.dispatchEvent(new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true })),
            ),
        );
        await page.locator('.showcase nav button').last().tap();
        for (const width of [320, 390, 550, 760, 901, 1440]) {
            await page.setViewportSize({ width, height: 800 });
            await frames(page);
            const cards = track.locator('.site-card');
            assert.equal(await cards.count(), 5);
            assert.deepEqual(
                await cards.evaluateAll((nodes) =>
                    nodes.filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1).map((n) => n.textContent.trim()),
                ),
                [],
                `${width}px: sites fit`,
            );
            assert.ok(
                await track.evaluate((t) => [...t.children].every((el) => el.scrollWidth <= el.clientWidth + 1)),
                `${width}px: no sideways chapter overflow`,
            );
        }
        return errors;
    },
    async 'Home: Reset leaves the layout pills behind the native dialog backdrop'(browser) {
        const { ctx, page, errors } = await open(browser, WIDE, { path: '/' });
        const bar = page.locator('[data-board-bar="home"]');
        const edit = bar.getByRole('button', { name: 'Edit layout' });
        const reset = bar.locator('.board-reset');
        await page.locator('#fin-chart > .panel-grab .panel-close').click({ force: true });
        assert.equal(await reset.innerText(), 'Reset layout');
        await reset.click();
        assert.equal(await reset.innerText(), 'Undo reset');
        assert.equal(await edit.innerText(), 'Edit layout');
        const trigger = page.locator('#openctaPopup');
        await trigger.click();
        const cta = page.locator('#ctaPopup');
        assert.ok(await cta.evaluate((d) => d.matches(':modal')));
        assert.match(await cta.evaluate((d) => getComputedStyle(d, '::backdrop').backdropFilter), /^blur\(/);
        assert.equal(await edit.evaluate((b) => getComputedStyle(b).borderRadius), '999px');
        assert.ok(
            await edit.evaluate((b) => {
                const r = b.getBoundingClientRect();
                return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('dialog')?.id === 'ctaPopup';
            }),
        );
        await cta.getByRole('button', { name: 'Close' }).click();
        assert.ok(await trigger.evaluate((b) => document.activeElement === b));
        await page.locator('.board[data-board="home"]').evaluate((board) => board.classList.add('is-lean'));
        await trigger.click();
        assert.equal(await cta.evaluate((d) => getComputedStyle(d, '::backdrop').backdropFilter), 'none');
        await page.keyboard.press('Escape');
        await page.locator('#discordSocial').click();
        const discord = page.locator('#discordPopup');
        for (const dialog of [cta, discord]) {
            const paint = await dialog.locator('.ctaPopup-close').evaluate((b) => {
                const s = getComputedStyle(b);
                return [s.borderRadius, s.borderTopWidth, s.backgroundImage !== 'none'];
            });
            assert.deepEqual(paint, ['50%', '1px', true]);
        }
        await discord.getByRole('button', { name: 'Close' }).click();
        assert.equal(await discord.evaluate((d) => d.open), false);
        await ctx.close();
        return errors;
    },
    async "Home: the page's Reset puts every box's blocks back too, its Undo puts each back, and a box's own Reset keeps to its box"(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        const save = (name) => page.evaluate((k) => localStorage.getItem(k), `board:${name}`);
        const shown = (sel, text) =>
            page.evaluate(
                ([sel, text]) => {
                    const b = [...document.querySelectorAll(`${sel} button`)].find((x) => x.textContent === text);
                    return !!b && !b.hidden;
                },
                [sel, text],
            );
        const press = (sel, text) =>
            page.evaluate(([sel, text]) => [...document.querySelectorAll(`${sel} button`)].find((x) => x.textContent === text).click(), [sel, text]);
        const bar = '[data-board-bar="home"]';
        const key = async (sel, k) => {
            await page.focus(sel);
            await page.keyboard.press(k);
            await sleep(400);
        };
        const hidden = (id) => page.evaluate((id) => document.getElementById(id).hidden, id);
        // A block hidden, its box no taller: the page, still at its default, offers its Reset (told by the box's board: the pictures in
        // view are in first, so no measure tells it)
        await center(page, 'finance');
        await steady(page);
        await page.click('#fin-chart > .panel-grab .panel-close', { force: true });
        await sleep(400);
        assert.deepEqual(
            [(await save('home-finance')) !== null, await save('home'), await shown(bar, 'Reset layout')],
            [true, null, true],
            'a block hidden, the page at its default: its Reset shows',
        );
        // The Lounge's lowest block a row lower (its box grows to hold it), then the box itself a row lower: Reset puts every board at its
        // default, nothing saved, and Undo stays on offer once the boxes have measured again
        const links = await cells(page, 'lg-links');
        await key('#lg-links .panel-grip', 'ArrowDown');
        await key('#lounge > .panel-head .panel-grip', 'ArrowDown');
        const mine = await Promise.all(['home', 'home-lounge-teaser', 'home-finance'].map(save));
        assert.ok(mine.every(Boolean), `each board saved: ${mine}`);
        await press(bar, 'Reset layout');
        await sleep(600);
        const states = () => page.evaluate(() => [...document.querySelectorAll('.board-tools .sr-only')].map((s) => s.textContent));
        const said = () => page.evaluate(() => document.querySelector('[data-board-bar="home"] .sr-only').textContent);
        assert.deepEqual(
            [
                await cells(page, 'lg-links'),
                await hidden('fin-chart'),
                await Promise.all(['home', 'home-lounge-teaser', 'home-finance'].map(save)),
                await shown(bar, 'Undo reset'),
                await shown('#amazonian > .panel-head', '↶'),
                (await states()).includes('Layout reset'),
                await said(),
            ],
            [links, false, [null, null, null], true, false, false, 'Layout reset'],
            "Reset: [the Lounge's links, the chart hidden, saves, Undo offered, an Undo on a box it changed nothing in, a box announcing it too, the page announcing]",
        );
        // The Lounge's intro hidden since, then Undo: the Finance box as it was, saved again; the Lounge box keeps its change, a row lower on
        // the page as the visitor had it, and holds its blocks as they are now (a row shorter than it was)
        await page.click('#lg-intro > .panel-grab .panel-close', { force: true });
        await sleep(400);
        await press(bar, 'Undo reset');
        await sleep(600);
        const [lounge, home] = [await save('home-lounge-teaser'), await save('home')];
        const box = (save) => JSON.parse(save).items.find((i) => i.id === 'lounge');
        const fits = await page.evaluate(() => {
            const b = document.querySelector('#lounge > .panel-body'),
                r = b.getBoundingClientRect().bottom - b.querySelector('.board').getBoundingClientRect().bottom;
            return b.scrollHeight - b.clientHeight <= 1 && r - parseFloat(getComputedStyle(b).paddingBottom) < 32;
        });
        const undone = [
            await hidden('fin-chart'),
            await hidden('lg-intro'),
            await cells(page, 'lg-links'),
            await save('home-finance'),
            lounge !== null && lounge !== mine[1],
            box(home).y,
            fits,
            await said(),
        ];
        assert.deepEqual(
            undone,
            [true, true, links, mine[2], true, box(mine[0]).y, true, 'Layout restored'],
            `Undo: [the chart hidden, the intro hidden, the links at their default, the Finance save, the Lounge's own, the box's row, it holds its blocks, the page announcing] ${JSON.stringify(undone)}`,
        );
        // The Lounge box's own Reset: its blocks only, the page and the Finance box left as they are
        await press('#lounge > .panel-head', '↺');
        await sleep(600);
        assert.deepEqual(
            [await hidden('lg-intro'), await save('home-lounge-teaser'), await save('home-finance'), await save('home'), await shown(bar, 'Reset layout')],
            [false, null, mine[2], home, true],
            "the box's own Reset",
        );
        return errors;
    },
    async "Home: the page's Reset takes a box's saves in every tier (a box hidden, or narrowed into its smaller layout), and offers Undo only while it would put something back"(
        browser,
    ) {
        const all = [];
        const saves = (page) =>
            page.evaluate(() =>
                Object.fromEntries(
                    Object.keys(localStorage)
                        .filter((k) => k.startsWith('board:'))
                        .sort()
                        .map((k) => [k, localStorage.getItem(k)]),
                ),
            );
        const bar = (page) =>
            page.evaluate(() =>
                [...document.querySelectorAll('[data-board-bar="home"] button')]
                    .filter((b) => !b.hidden && !b.matches('.board-edit'))
                    .map((b) => b.textContent)
                    .join(),
            );
        const press = async (page, sel) => {
            await page.evaluate(
                (sel) => [...document.querySelectorAll(`${sel} button`)].find((b) => !b.hidden && /Reset|Undo|↺|↶/.test(b.textContent)).click(),
                sel,
            );
            await sleep(700);
            await steady(page);
        };
        const custom = (page) => page.evaluate(() => document.querySelector('#lounge .board').hasAttribute('data-custom'));
        // A phone: the Lounge's links a row lower, then the whole box hidden (it has no width now). Reset clears every save, the box shows at
        // its default; Undo puts both saves back and hides the box again
        {
            const { page, errors } = await open(browser, PHONE, { path: '/' });
            all.push(...errors);
            await page.focus('#lg-links .panel-grip');
            await page.keyboard.press('ArrowDown');
            await sleep(400);
            await center(page, 'lounge');
            await page.evaluate(() => document.querySelector('#lounge > .panel-head .panel-close').click());
            await sleep(400);
            const before = await saves(page);
            assert.deepEqual(Object.keys(before), ['board:home-lounge-teaser:phone', 'board:home:phone'], 'arranged: the box and the page saved');
            await press(page, '[data-board-bar="home"]');
            assert.deepEqual(
                [await saves(page), await page.evaluate(() => document.getElementById('lounge').hidden), await custom(page), await bar(page)],
                [{}, false, false, 'Undo reset'],
                'phone, Reset: [saves, the box hidden, its blocks custom, the bar]',
            );
            await press(page, '[data-board-bar="home"]');
            assert.deepEqual(
                [await saves(page), await page.evaluate(() => document.getElementById('lounge').hidden)],
                [before, true],
                'phone, Undo: [saves, the box hidden]',
            );
            await page.context().close();
        }
        // Wide, the page at its default and only the Lounge box's blocks arranged: after the page's Reset, the box's own Undo leaves the
        // page's Undo nothing to put back, so the page offers Reset again
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        all.push(...errors);
        await center(page, 'lounge');
        await page.evaluate(() => document.querySelector('#lg-intro > .panel-grab .panel-close').click());
        await sleep(400);
        await press(page, '[data-board-bar="home"]');
        await press(page, '#lounge > .panel-head');
        assert.deepEqual(
            [await page.evaluate(() => document.getElementById('lg-intro').hidden), await bar(page)],
            [true, 'Reset layout'],
            "the box's own Undo: [the intro hidden, the page's bar]",
        );
        // The box then narrowed into its 12-column layout (its wide save, the intro hidden, still kept): the page's Reset widens the box back,
        // and its blocks come back at their default rather than from that save
        await page.focus('#lounge > .panel-edge[data-dir="se"]');
        for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
        await sleep(800);
        await steady(page);
        const inner = () => page.evaluate(() => getComputedStyle(document.querySelector('#lounge .board')).getPropertyValue('--cols').trim());
        assert.equal(await inner(), '12', 'narrowed into its 12-column layout');
        await press(page, '[data-board-bar="home"]');
        assert.deepEqual(
            [await inner(), await page.evaluate(() => document.getElementById('lg-intro').hidden), await custom(page), await saves(page)],
            ['24', false, false, {}],
            'narrowed, Reset: [columns, the intro hidden, custom, saves]',
        );
        return all.concat(errors);
    },
    async "Home: the page's Reset keeps a box's Undo with storage blocked or full, and pressed mid-drag it lands"(browser) {
        const all = [];
        // Storage that throws (cookies off), or that's full (writes refused, reads fine): a box's saves are kept for the visit, so the Reset holds
        // them as it would. The box narrowed into its 12-column layout and a block hidden there: the Reset widens it back, so Undo puts back a
        // tier's layout it's no longer in
        const blocked = () =>
            Object.defineProperty(window, 'localStorage', {
                get() {
                    throw new DOMException('Access is denied for this document.', 'SecurityError');
                },
            });
        const full = () => {
            Storage.prototype.setItem = () => {
                throw new DOMException('full', 'QuotaExceededError');
            };
        };
        for (const init of [blocked, full]) {
            const { page, errors } = await open(browser, WIDE, { path: '/', init });
            all.push(...errors);
            const bar = () =>
                page.evaluate(() =>
                    [...document.querySelectorAll('[data-board-bar="home"] button')]
                        .filter((b) => !b.hidden && !b.matches('.board-edit'))
                        .map((b) => b.textContent)
                        .join(),
                );
            const press = async () => {
                await page.evaluate(() =>
                    [...document.querySelectorAll('[data-board-bar="home"] button')].find((b) => !b.hidden && /Reset|Undo/.test(b.textContent)).click(),
                );
                await sleep(700);
            };
            const box = () =>
                page.evaluate(() => [
                    getComputedStyle(document.querySelector('#lounge .board')).getPropertyValue('--cols').trim(),
                    document.getElementById('lg-intro').hidden,
                ]);
            await center(page, 'lounge');
            await page.focus('#lounge > .panel-edge[data-dir="se"]');
            for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft');
            await sleep(800);
            await steady(page);
            await page.evaluate(() => document.querySelector('#lg-intro > .panel-grab .panel-close').click());
            await sleep(400);
            assert.deepEqual(await box(), ['12', true], `${init.name}, narrowed: [columns, the intro hidden]`);
            await press();
            assert.deepEqual([...(await box()), await bar()], ['24', false, 'Undo reset'], `${init.name}, after Reset: [columns, the intro hidden, the bar]`);
            await press();
            assert.deepEqual(await box(), ['12', true], `${init.name}, after Undo: [columns, the intro hidden]`);
            await page.context().close();
        }
        // A panel being dragged when Reset is pressed (a second pointer, a script): the gesture ends first, so it can't land its move over the default
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        all.push(...errors);
        const def = await Promise.all(['socials', 'promo'].map((id) => cells(page, id)));
        await center(page, 'promo');
        await page.focus('#promo .panel-grip');
        await page.keyboard.press('ArrowDown');
        await sleep(400);
        await center(page, 'socials');
        const box = await page.locator('#socials > .panel-head').boundingBox(),
            x = box.x + box.width / 2,
            y = box.y + 20;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 6, y + 6);
        await page.mouse.move(x + 60, y + 160, { steps: 6 });
        await page.evaluate(() =>
            [...document.querySelectorAll('[data-board-bar="home"] button')].find((b) => !b.hidden && /Reset/.test(b.textContent)).click(),
        );
        await sleep(300);
        await page.mouse.up();
        await sleep(900);
        assert.deepEqual(
            [await Promise.all(['socials', 'promo'].map((id) => cells(page, id))), await page.evaluate(() => localStorage.getItem('board:home'))],
            [def, null],
            'Reset mid-drag: [the default, no save]',
        );
        return all.concat(errors);
    },
    async "Home: a block made taller holds what it holds in its middle (none of it out of reach when it's too tall), and a block narrowed keeps its pills inside it"(
        browser,
    ) {
        const all = [];
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        all.push(...errors);
        const corner = async (page, id, key, n, wait = 400) => {
            await page.focus(`#${id} > .panel-edge[data-dir="se"]`);
            for (let i = 0; i < n; i++) await page.keyboard.press(key);
            await sleep(wait);
        };
        // Slack, six rows taller: its address as far from the block's top as from its bottom
        await corner(page, 'az-slack', 'ArrowDown', 6);
        const gaps = await page.evaluate(() => {
            const b = document.querySelector('#az-slack > .panel-body').getBoundingClientRect(),
                r = document.querySelector('#az-slack .work-email').getBoundingClientRect();
            return [r.top - b.top, b.bottom - r.bottom].map(Math.round);
        });
        assert.ok(gaps[0] > 40 && Math.abs(gaps[0] - gaps[1]) <= 1, `Slack's room above and below: ${gaps}`);
        // Too tall for its block (forced here: the engine never makes a block's body shorter than what it holds), what it holds starts at
        // the body's top, where it can be scrolled to, not centered past it
        const over = await page.evaluate(() => {
            const b = document.querySelector('#az-tools > .panel-body');
            Object.assign(b.style, { flex: 'none', height: '120px', transition: 'none' }); // (the height would ease in)
            const top = b.firstElementChild.getBoundingClientRect().top - b.getBoundingClientRect().top;
            b.removeAttribute('style');
            return Math.round(top);
        });
        assert.ok(over >= 0, `too tall for its block, the tools' first note sits ${over}px from the body's top`);
        await page.context().close();
        // In every tier: at its default height what each block holds sits within half a row of its top (the room its rows round up to).
        // Narrowed by its own width, not its box's: nothing a block holds past its sides, no pill over another; at 901px a box keeps 24 columns, where a sixth of it would be narrower than a pill
        const fits = (page, id) =>
            page.evaluate((id) => {
                const b = document.querySelector(`#${id} > .panel-body`),
                    box = b.getBoundingClientRect();
                const past = [...b.querySelectorAll('*')]
                    .filter((n) => {
                        const r = n.getBoundingClientRect();
                        return r.width && (r.left < box.left - 1 || r.right > box.right + 1);
                    })
                    .map((n) => n.className || n.tagName);
                const over = ['.site-card', '.pillBtn'].flatMap((q) => {
                    const rs = [...b.querySelectorAll(q)].map((n) => n.getBoundingClientRect());
                    return rs.flatMap((a, i) =>
                        rs.slice(i + 1).filter((c) => a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1),
                    );
                }).length;
                return { width: Math.round(box.width), past, over, sideways: b.scrollWidth - b.clientWidth };
            }, id);
        for (const opts of [
            { viewport: { width: 1440, height: 900 } },
            { viewport: { width: 901, height: 900 } },
            { ...PHONE, viewport: { width: 390, height: 900 } },
        ]) {
            const width = opts.viewport.width;
            const { page, errors } = await open(browser, opts, { path: '/' });
            all.push(...errors);
            const low = await page.evaluate(() =>
                [...document.querySelectorAll('.panel .board > .panel > .panel-body')].flatMap((b) => {
                    const k = [...b.children].find((c) => c.checkVisibility() && getComputedStyle(c).position !== 'absolute');
                    const d =
                        k.getBoundingClientRect().top -
                        parseFloat(getComputedStyle(k).marginTop) -
                        b.getBoundingClientRect().top -
                        parseFloat(getComputedStyle(b).paddingTop);
                    return d > parseFloat(getComputedStyle(b.closest('.board')).gridAutoRows) / 2 + 0.5
                        ? [`${b.parentElement.id} ${Math.round(d)}px down`]
                        : [];
                }),
            );
            assert.deepEqual(low, [], `${width}px: what a block holds further than half a row from its top at its default height`);
            for (const id of ['lg-links', 'az-tools', 'fin-intro']) {
                await corner(page, id, 'ArrowLeft', 24);
                const got = await fits(page, id);
                assert.deepEqual(
                    [got.past, got.over, got.sideways <= 1],
                    [[], 0, true],
                    `${id} at ${width}px, squeezed to ${got.width}px: ${JSON.stringify(got)}`,
                );
            }
            await page.context().close();
        }
        return all;
    },
    async "a meme on a clear board wears its box's frame, its picture stretched to it, and Fit gives it the picture's shape inside the frame"(browser) {
        const all = [];
        // Every slot shows a picture three times as tall as it's wide
        const tall = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="300"><rect width="100" height="300" fill="oklch(0.6 0.2 300)"/></svg>';
        const route = [
            (url) => /meme-list\.json$|tall\.svg$/.test(url.pathname),
            (r) =>
                r.request().url().endsWith('.json')
                    ? r.fulfill({ contentType: 'application/json', body: JSON.stringify(['/assets/memes/tall.svg']) })
                    : r.fulfill({ contentType: 'image/svg+xml', body: tall }),
        ];
        const look = (page, id) =>
            page.evaluate((id) => {
                const p = document.getElementById(id),
                    c = getComputedStyle(p),
                    slot = p.querySelector('.random-meme-fixed');
                return [c.borderTopWidth, c.paddingTop, getComputedStyle(slot, '::before').content, getComputedStyle(slot.querySelector('img')).objectFit];
            }, id);
        const frost = (page, id) => page.evaluate((id) => getComputedStyle(document.getElementById(id)).backdropFilter, id);
        // Framed and unlabeled on the clear boards (the Lounge), Nexus's glass board keeping its slot's label; the picture
        // stretched to its frame on each (Doshus, 2026-10-17)
        for (const [path, id, want] of [
            ['/thelounge.html', 'meme-1', ['2px', '8px', 'none', 'fill']],
            ['/nexus.html', 'meme-1', ['1px', '0px', '"MEDIA / NODE"', 'fill']],
        ]) {
            const { page, errors } = await open(browser, { viewport: { width: 1440, height: 1400 } }, { path, route });
            all.push(...errors);
            await center(page, id); // its picture loads lazily
            await page.waitForFunction((id) => document.querySelector(`#${id} img`)?.complete, id);
            assert.deepEqual(await look(page, id), want, `${path} #${id}: border, padding, label, fit`);
            if (path === '/thelounge.html') {
                // Frosted over the sky, and not on a struggling machine (the board's lean mode, as board.js sets it)
                const rest = await frost(page, id);
                await page.evaluate(() => document.querySelector('.board').classList.add('is-lean'));
                assert.deepEqual([rest, await frost(page, id)], ['blur(10px)', 'none'], `${path} #${id}: frosted at rest, then lean`);
                // Fit still uses the natural aspect ratio of the picture inside its frame.
                await page.dblclick('#meme-1 > .panel-edge[data-dir="se"]');
                await sleep(600);
                const slot = await page.locator('#meme-1 > .random-meme-fixed').boundingBox();
                assert.ok(Math.abs(slot.height - slot.width * 3) <= 17, `fitted: ${slot.width}x${slot.height}`);
            }
            await page.context().close();
        }
        return all;
    },
    async "Home: a block's links take their presses, its strip covering nothing, and on a touch screen its ✕ and corner wait for a finger to pick it"(browser) {
        const all = [];
        // Every control a block holds answers a press anywhere on it: no block's strip or dots are over it,
        // and on a touch screen, at rest, nothing of the board's (a pointer sees a ✕ or corner as it reaches the block)
        const covered = (page, touch) =>
            page.evaluate(async (touch) => {
                const out = [];
                for (const n of document.querySelectorAll(
                    '.panel .board > .panel > :is(.panel-body, .random-meme-fixed) :is(a, button, input, label, #slackText)',
                )) {
                    n.scrollIntoView({ block: 'center' });
                    await new Promise(requestAnimationFrame);
                    const r = n.getBoundingClientRect();
                    if (!r.width || !r.height) continue;
                    for (const [fx, fy] of [
                        [0.5, 0.5],
                        [0.1, 0.15],
                        [0.9, 0.15],
                        [0.1, 0.85],
                        [0.9, 0.85],
                    ]) {
                        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
                        const chrome =
                            hit &&
                            !n.contains(hit) &&
                            (hit.matches('.panel-grab') ? hit : hit.closest(touch ? '.panel-dots, .panel-tools, .panel-edge' : '.panel-dots'));
                        if (chrome) {
                            out.push(`${n.closest('.panel').id} "${n.textContent.trim().slice(0, 16)}" under its ${chrome.className.split(' ')[0]}`);
                            break;
                        }
                    }
                }
                return out;
            }, touch);
        // A block's thin resize edges tile the gutter beside it: none overlaps a control it holds (they'd take its last
        // 5px), and a pointer can reach every one (a neighbour's mustn't cover it)
        const edged = (page) =>
            page.evaluate(async () => {
                const out = [];
                for (const p of document.querySelectorAll('.panel .board > .panel')) {
                    const edges = [...p.querySelectorAll(':scope > .panel-edge:not([data-dir="se"])')].filter((e) => e.checkVisibility());
                    const body = p.querySelector(':scope > :is(.panel-body, .random-meme-fixed)').getBoundingClientRect(); // what scrolls past it is clipped (the card carousel)
                    for (const n of p.querySelectorAll(':scope > :is(.panel-body, .random-meme-fixed) :is(a, button, input, label, #slackText)')) {
                        const c = n.getBoundingClientRect(),
                            r = {
                                left: Math.max(c.left, body.left),
                                right: Math.min(c.right, body.right),
                                top: Math.max(c.top, body.top),
                                bottom: Math.min(c.bottom, body.bottom),
                            };
                        for (const e of edges) {
                            const b = e.getBoundingClientRect();
                            if (
                                c.width &&
                                Math.min(r.right, b.right) - Math.max(r.left, b.left) > 0 &&
                                Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 0
                            )
                                out.push(`${p.id} "${n.textContent.trim().slice(0, 16)}" under its ${e.dataset.dir} edge`);
                        }
                    }
                    for (const e of edges) {
                        e.scrollIntoView({ block: 'center', inline: 'nearest' });
                        await new Promise(requestAnimationFrame);
                        const b = e.getBoundingClientRect();
                        if (
                            ![0.25, 0.5, 0.75].some((fx) =>
                                [0.25, 0.5, 0.75].some((fy) => document.elementFromPoint(b.left + b.width * fx, b.top + b.height * fy) === e),
                            )
                        )
                            out.push(`${p.id}'s ${e.dataset.dir} edge out of reach`);
                    }
                }
                return out;
            });
        for (const [opts, touch] of [
            [WIDE, false],
            [{ viewport: { width: 900, height: 800 } }, false],
            [{ viewport: { width: 768, height: 800 } }, false],
            [FOLD, true],
            [PHONE, true],
        ]) {
            const { page, errors } = await open(browser, opts, { path: '/' });
            all.push(...errors);
            assert.deepEqual([...(await covered(page, touch)), ...(touch ? [] : await edged(page))], [], `${opts.viewport.width}px`);
            await page.context().close();
        }
        // A pointer: a click on the Slack line (a plain span, clickable) and on a link at the top of their blocks lands on them;
        // a drag from the strip's band on a block's text moves it; one starting below the band selects text, as it did
        {
            const { page, errors } = await open(browser, WIDE, { path: '/' });
            all.push(...errors);
            await page.evaluate(() => {
                window.__clicked = [];
                addEventListener(
                    'click',
                    (e) => {
                        window.__clicked.push(e.target.closest('#slackText') ? 'slack' : e.target.closest('a') ? 'link' : e.target.className);
                        e.preventDefault();
                    },
                    true,
                );
            });
            for (const q of ['#slackText', '#lg-links a']) {
                await page.evaluate((q) => document.querySelector(q).scrollIntoView({ block: 'center' }), q);
                await sleep(150);
                const b = await page.locator(q).first().boundingBox();
                await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
                await sleep(100);
            }
            assert.deepEqual(await page.evaluate(() => window.__clicked), ['slack', 'link'], "clicks on a block's content");
            await center(page, 'amazonian');
            const intro = await cells(page, 'az-intro');
            await drag(page, '#az-intro p', 0, 120);
            assert.ok(
                (await cells(page, 'az-intro'))[1] > intro[1],
                `the Amazonian intro dragged down by its text: ${intro} -> ${await cells(page, 'az-intro')}`,
            );
            const tools = await cells(page, 'az-tools');
            const t = await page.locator('#az-tools .tool-description').nth(2).boundingBox();
            await page.mouse.move(t.x + 10, t.y + t.height / 2);
            await page.mouse.down();
            await page.mouse.move(t.x + 200, t.y + t.height / 2, { steps: 8 });
            await page.mouse.up();
            await sleep(200);
            assert.deepEqual(
                [await cells(page, 'az-tools'), (await page.evaluate(() => getSelection().toString())).length > 5],
                [tools, true],
                'a drag on the tool notes below the band selects their text',
            );
            await page.context().close();
        }
        // A finger: held on a block it lifts (selecting nothing meanwhile); let go, the block is picked, its ✕ shown
        // and live, and a tap on it hides the block. A press elsewhere unpicks one
        {
            const { ctx, page, errors } = await open(browser, PHONE, { path: '/' });
            all.push(...errors);
            const cdp = await ctx.newCDPSession(page);
            const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
            const close = (id) =>
                page.evaluate((id) => {
                    const p = document.getElementById(id),
                        c = p.querySelector(':scope > .panel-grab .panel-close'),
                        r = c.getBoundingClientRect(),
                        hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                    return {
                        picked: p.classList.contains('is-picked'),
                        shown: getComputedStyle(c.parentElement).opacity,
                        live: !!hit?.closest('.panel-close') && p.contains(hit),
                        at: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
                    };
                }, id);
            // A finger-sized touch (Chromium moves one onto whatever answers a press nearby); a link it ends on doesn't navigate
            const hold = async (at, mid) => {
                await touch('touchStart', [{ ...at, radiusX: 12, radiusY: 12 }]);
                await sleep(200);
                const during = await mid?.();
                await sleep(500);
                await touch('touchEnd', []);
                await sleep(300);
                return during;
            };
            await page.evaluate(() => addEventListener('click', (e) => e.target.closest('a') && e.preventDefault(), true));
            await center(page, 'lg-links');
            const rest = await close('lg-links');
            const dots = await page.evaluate(() => {
                const r = document.querySelector('#lg-links > .panel-dots').getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            });
            const selecting = await hold(dots, () => page.evaluate(() => getComputedStyle(document.getElementById('lg-links')).userSelect));
            const picked = await close('lg-links');
            await touch('touchStart', [picked.at]);
            await touch('touchEnd', []);
            await sleep(400);
            const hidden = await page.evaluate(() => !document.getElementById('lg-links').checkVisibility());
            assert.deepEqual(
                [rest.picked, rest.shown, rest.live, selecting, picked.picked, picked.shown, picked.live, hidden],
                [false, '0', false, 'none', true, '1', true, true],
                'the Lounge links at rest, held, picked, then their ✕ tapped',
            );
            // The Slack line, held by its icon and let go, then a press on the page's hero
            await center(page, 'az-slack');
            const icon = await page.locator('#az-slack .slack-icon').boundingBox();
            await hold({ x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 });
            const slack = await close('az-slack');
            await page.evaluate(() => scrollTo(0, 0));
            await sleep(200);
            await touch('touchStart', [{ x: 20, y: 200 }]);
            await touch('touchEnd', []);
            await sleep(200);
            await center(page, 'az-slack');
            const after = await close('az-slack');
            assert.deepEqual([slack.picked, slack.live, after.picked, after.live], [true, true, false, false], 'the Slack line picked, then a press elsewhere');
            await page.context().close();
        }
        return all;
    },
    async "a block's press ends wherever the pointer goes, a finger let go clicks nothing, and a touch laptop's tap finds no unseen ✕"(browser) {
        const all = [];
        const pressed = () => document.querySelector('.panel.is-pressed, .board.is-arranging') !== null;
        // A mouse flicked out of a block's band and let go outside: nothing stays armed, so pointing at the block again carries nothing
        {
            const { page, errors } = await open(browser, WIDE, { path: '/' });
            all.push(...errors);
            await center(page, 'lounge');
            const before = await cells(page, 'lg-intro');
            const t = await page.locator('#lg-intro p').boundingBox();
            let x = t.x + 40,
                y = t.y + t.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x, y - 100); // one event, out of the block
            await page.mouse.up();
            await sleep(300);
            await page.mouse.move(x + 30, y + 10, { steps: 5 });
            await sleep(300);
            assert.deepEqual([await page.evaluate(pressed), await cells(page, 'lg-intro')], [false, before], 'the Lounge intro after a flick out and back');
            // A release the page never saw (the next move has no button down): the press ends, carrying nothing on that move
            // (pressed mid-screen: near its top or bottom a carried block scrolls the page, and moves with it)
            const cdp = await page.context().newCDPSession(page);
            await center(page, 'lg-intro');
            ({ x, y } = await page
                .locator('#lg-intro p')
                .boundingBox()
                .then((t) => ({ x: t.x + 40, y: t.y + t.height / 2 })));
            await page.mouse.move(x, y);
            await page.mouse.down();
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 60, y: y + 40, buttons: 0 });
            await sleep(200);
            const unseen = await page.evaluate(pressed);
            await page.mouse.up();
            // Carried by one jump, then a change under the gesture (another box's board told the page it grew): it stays where the jump left it
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + 120, y + 90);
            await sleep(150);
            const carried = await page.evaluate(() => document.getElementById('lg-intro').style.translate);
            await page.evaluate(() => document.querySelector('#finance .board').dispatchEvent(new CustomEvent('boardchange', { bubbles: true, detail: 0 })));
            await sleep(150);
            const told = await page.evaluate(() => document.getElementById('lg-intro').style.translate);
            await page.keyboard.press('Escape');
            await page.mouse.up();
            assert.deepEqual(
                [unseen, told],
                [false, carried],
                `a press whose release went unseen, and a carried block when the page is told of a change: ${JSON.stringify([unseen, told, carried])}`,
            );
            // Keep the iframe drag regression without loading a third-party player on Home.
            await page.locator('#lg-intro .panel-body').evaluate((body) => body.replaceChildren(document.createElement('iframe')));
            await center(page, 'lg-intro');
            const d = await page.locator('#lg-intro > .panel-dots').boundingBox();
            await page.mouse.move(d.x + d.width / 2, d.y + 6);
            await page.mouse.down();
            for (const dy of [25, 60]) {
                await page.mouse.move(d.x + d.width / 2, d.y + 6 + dy);
                await sleep(16);
            }
            await sleep(150);
            const lifted = await page.evaluate(() => document.querySelector('#lounge .board').classList.contains('is-arranging'));
            await page.keyboard.press('Escape');
            await page.mouse.up();
            assert.equal(lifted, true, 'An iframe block lifted by its dots, the first move landing on its frame');
            await page.context().close();
        }
        // A finger held still and let go: the click it fires reaches nothing, not the ✕ its pick just made live under it
        // (held where that ✕ sits) nor the Slack line. A finger's drag fires none, so a real tap right after it still lands
        {
            const { ctx, page, errors } = await open(browser, PHONE, { path: '/' });
            all.push(...errors);
            const cdp = await ctx.newCDPSession(page);
            const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
            await page.evaluate(() => {
                window.__hit = [];
                for (const q of ['#lg-links a', '#slackText'])
                    document.querySelector(q).addEventListener('click', (e) => {
                        e.preventDefault();
                        window.__hit.push(q);
                    });
            });
            const at = (q) =>
                page.evaluate((q) => {
                    const r = document.querySelector(q).getBoundingClientRect();
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2, radiusX: 12, radiusY: 12 };
                }, q);
            const held = ['lg-intro', 'lg-links', 'az-tools', 'fin-intro'];
            for (const [id, q] of [...held.map((id) => [id, `#${id} > .panel-grab .panel-close`]), ['az-slack', '#slackText']]) {
                await center(page, id);
                await touch('touchStart', [await at(q)]);
                await sleep(700);
                await touch('touchEnd', []);
                await sleep(500);
            }
            const after = await page.evaluate((held) => [window.__hit.splice(0), held.filter((id) => !document.getElementById(id).checkVisibility())], held);
            await center(page, 'lg-intro');
            const d = await at('#lg-intro > .panel-dots');
            await touch('touchStart', [d]);
            await sleep(700);
            for (const dy of [40, 80, 120]) {
                await touch('touchMove', [{ ...d, y: d.y + dy }]);
                await sleep(60);
            }
            await touch('touchEnd', []);
            await page.evaluate(() => document.getElementById('lg-links').scrollIntoView({ block: 'center' })); // at once: inside the 400ms a let-go finger's click is waited for
            const pill = await at('#lg-links a');
            await touch('touchStart', [pill]);
            await touch('touchEnd', []);
            await sleep(300);
            after.push(await page.evaluate(() => window.__hit));
            assert.deepEqual(after, [[], [], ['#lg-links a']], 'clicks after holds, the blocks they hid, and a tap on a link just after a drag');
            await page.context().close();
        }
        // A touch laptop (a pointer that hovers, and a finger; a page alone can't emulate both): a tap where a block's unseen ✕ sits reaches what's under it
        {
            const laptop = inEdit(
                await chromium.launch({
                    ...LAUNCH,
                    args: [...LAUNCH.args, '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=2,availablePointerTypes=6'],
                }),
            );
            const { ctx, page, errors } = await open(laptop, { viewport: { width: 1440, height: 900 } }, { path: '/' }); // (hasTouch would report no hover; a CDP touch needs none)
            all.push(...errors);
            const cdp = await ctx.newCDPSession(page);
            const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
            const hid = [];
            for (const id of ['lg-intro', 'az-intro', 'lg-links']) {
                await center(page, id);
                const c = await page.evaluate((id) => {
                    const r = document.querySelector(`#${id} > .panel-grab .panel-close`).getBoundingClientRect();
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2, radiusX: 12, radiusY: 12 };
                }, id);
                await touch('touchStart', [c]);
                await touch('touchEnd', []);
                await sleep(400);
                if (!(await page.evaluate((id) => document.getElementById(id).checkVisibility(), id))) hid.push(id);
            }
            const hover = await page.evaluate(() => matchMedia('(hover: hover)').matches),
                fingered = await page.evaluate(() => document.documentElement.hasAttribute('data-touch'));
            await page.mouse.move(720, 450); // over the links, centered last (a frame keeps a mouse's moves from the page)
            await page.mouse.move(740, 460);
            const moused = await page.evaluate(() => document.documentElement.hasAttribute('data-touch'));
            await laptop.close();
            assert.deepEqual(
                [hover, hid, fingered, moused],
                [true, [], true, false],
                `a tap where a block's ✕ sits unseen, and the finger's mode once a mouse moves: ${JSON.stringify([hover, hid, fingered, moused])}`,
            );
        }
        return all;
    },
    async "a box's blocks: a window swept across measures them once it rests, and a box resized into their phone tier holds them while the pointer does"(
        browser,
    ) {
        const all = [];
        // Swept within the wide tier, 35 steps, while the page's clock stands but for 4ms a step: the 150ms it takes for a rest
        // aren't over before the sweep is, however slow the machine. No inner board reads its layout until then, and each a few
        // times after (1 to 3 seen), not once a step
        {
            const init = () => {
                window.__reads = {};
                const get = Storage.prototype.getItem;
                Storage.prototype.getItem = function (k) {
                    window.__reads[k] = (window.__reads[k] ?? 0) + 1;
                    return get.call(this, k);
                };
            };
            const { page, errors } = await open(browser, WIDE, { path: '/', init });
            all.push(...errors);
            await steady(page);
            const reads = () => page.evaluate(() => Object.entries(window.__reads).filter(([k]) => /^board:home-/.test(k)));
            await page.clock.install();
            await page.clock.pauseAt(Date.now() + 1000);
            await page.evaluate(() => {
                window.__reads = {};
            });
            for (let w = 1440; w >= 1100; w -= 10) {
                await page.setViewportSize({ width: w, height: 900 });
                await page.clock.runFor(4);
            }
            assert.deepEqual(await reads(), [], "inner boards' reads during the sweep");
            await page.clock.resume();
            await steady(page);
            const after = await reads();
            assert.ok(after.length && after.every(([, n]) => n <= 3), `inner boards' reads after the sweep: ${JSON.stringify(after)}`);
            await page.context().close();
        }
        // The Lounge box narrowed by its edge into its blocks' phone tier and held there: it holds its blocks, nothing scrolling inside
        {
            const { page, errors } = await open(browser, WIDE, { path: '/' });
            all.push(...errors);
            await center(page, 'lounge');
            const e = await page.locator('#lounge > .panel-edge[data-dir="e"]').boundingBox(),
                x = e.x + e.width / 2,
                y = e.y + e.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x - 650, y, { steps: 10 });
            let held;
            const holds = async () => {
                held = await page.evaluate(() => {
                    const box = document.getElementById('lounge'),
                        body = box.querySelector(':scope > .panel-body'),
                        board = body.querySelector('.board');
                    const last = Math.max(
                        ...[...board.querySelectorAll(':scope > .panel')].filter((p) => !p.hidden).map((p) => p.getBoundingClientRect().bottom),
                    );
                    return {
                        cols: getComputedStyle(board).getPropertyValue('--cols').trim(),
                        inside: Math.round(body.scrollHeight - body.clientHeight),
                        past: Math.round(last - body.getBoundingClientRect().bottom),
                    };
                });
                return [held.cols, held.inside <= 1, held.past <= 0];
            };
            const did = await becomes(holds, ['6', true, true]);
            await page.mouse.up();
            assert.deepEqual(did, ['6', true, true], `the Lounge box held at its blocks' phone tier: ${JSON.stringify(held)}`);
            await page.context().close();
        }
        return all;
    },
    async "Home: the Amazonian box's blocks sit where its content did"(browser) {
        const all = [];
        // Tops of the intro, the Slack line and the tools from the box's content edge, on the page before (its toggle hidden: no work links here)
        const was = { 1440: [0, 42, 105], 901: [0, 42, 105], 390: [0, 85, 147] };
        for (const opts of [
            { viewport: { width: 1440, height: 900 } },
            { ...FOLD, viewport: { width: 901, height: 700 } },
            { ...PHONE, viewport: { width: 390, height: 700 } },
        ]) {
            const { page, errors } = await open(browser, opts, { path: '/' });
            all.push(...errors);
            const w = opts.viewport.width;
            // Each read where it would sit at its block's top: a block holds what it holds in its middle, in the room its rows round up to
            const got = await page.evaluate(() => {
                const b = document.querySelector('#amazonian > .panel-body'),
                    top = b.getBoundingClientRect().top + parseFloat(getComputedStyle(b).paddingTop);
                const lift = (n) => {
                    const body = n.closest('.panel-body'),
                        k = [...body.children].find((c) => c.checkVisibility() && getComputedStyle(c).position !== 'absolute');
                    return (
                        k.getBoundingClientRect().top -
                        parseFloat(getComputedStyle(k).marginTop) -
                        body.getBoundingClientRect().top -
                        parseFloat(getComputedStyle(body).paddingTop)
                    );
                };
                return {
                    tops: ['#az-intro p', '#az-slack .work-email', '#az-tools .tool-description'].map((q) => {
                        const n = document.querySelector(q);
                        return Math.round(n.getBoundingClientRect().top - top - lift(n));
                    }),
                    inside: b.scrollHeight - b.clientHeight,
                };
            });
            assert.deepEqual(
                [got.tops.map((t, i) => Math.abs(t - was[w][i]) <= 8), got.inside <= 1],
                [[true, true, true], true],
                `${w}px: ${JSON.stringify(got)} (tops were ${was[w]})`,
            );
            await page.context().close();
        }
        return all;
    },
    async 'Home: the social shelf reflows live and stays centered as its panel grows'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/' });
        await center(page, 'socials');
        const shelf = () =>
            page.locator('#socials').evaluate((panel) => {
                const rect = (s) => panel.querySelector(s).getBoundingClientRect();
                const frame = panel.getBoundingClientRect(),
                    body = rect('.panel-body'),
                    carousel = rect('.social-carousel');
                const tile = rect('.social-item'),
                    next = rect('.social-next'),
                    rail = rect('.social-progress');
                const midpoint = (r) => (r.left + r.right) / 2;
                const promo = document.querySelector('.promo-link').getBoundingClientRect();
                return {
                    w: frame.width,
                    h: frame.height,
                    tile: tile.width,
                    center: Math.abs(midpoint(carousel) - midpoint(frame)),
                    rail: Math.abs(midpoint(rail) - midpoint(frame)),
                    arrow: Math.abs((tile.top + tile.bottom - next.top - next.bottom) / 2),
                    space: carousel.top - body.top,
                    gap: promo.top - frame.bottom,
                    inside: panel.querySelector('.panel-body').scrollTop,
                    resizing: panel.classList.contains('is-resizing'),
                };
            });
        const start = await shelf();
        assert.ok(start.center < 1 && start.rail < 1 && start.arrow < 1 && start.gap >= 96, JSON.stringify(start));
        const edge = await page.locator('#socials > .panel-edge[data-dir="se"]').boundingBox();
        const x = edge.x + edge.width / 2,
            y = edge.y + edge.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 220, y + 90, { steps: 8 });
        await frames(page);
        const a = await shelf();
        await page.mouse.move(x - 340, y + 168, { steps: 8 });
        await frames(page);
        const b = await shelf();
        await page.mouse.up();
        assert.ok(a.resizing && b.resizing && start.w > a.w && a.w > b.w && start.h < a.h && a.h < b.h, JSON.stringify({ start, a, b }));
        assert.ok(start.tile > a.tile && a.tile > b.tile && b.space - a.space > 24, JSON.stringify({ start, a, b }));
        assert.ok(
            [a, b].every((s) => s.center < 1 && s.rail < 1 && s.arrow < 1 && s.inside === 0),
            JSON.stringify({ a, b }),
        );
        return errors;
    },
    async "Home: a box can't be made smaller than what it holds, and the card's frame follows its cells as it's resized"(browser) {
        const { page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } }, { path: '/' });
        const state = (id) =>
            page.evaluate((id) => {
                const p = document.getElementById(id),
                    r = p.getBoundingClientRect(),
                    g = p.parentElement.querySelector(':scope > .board-ghost'),
                    b = p.querySelector(':scope > .panel-body'),
                    h2 = p.querySelector('.panel-head > h2');
                const kids = [...b.children].filter((k) => getComputedStyle(k).position !== 'absolute');
                let broken = false;
                if (h2)
                    for (const walk = document.createTreeWalker(h2, NodeFilter.SHOW_TEXT); walk.nextNode();)
                        for (const m of walk.currentNode.textContent.matchAll(/\S+/g)) {
                            const t = document.createRange();
                            t.setStart(walk.currentNode, m.index);
                            t.setEnd(walk.currentNode, m.index + m[0].length);
                            broken ||= new Set([...t.getClientRects()].map((l) => Math.round(l.top))).size > 1;
                        }
                return {
                    right: Math.round(r.right),
                    ghost: g.hidden ? null : Math.round(g.getBoundingClientRect().right),
                    below: g.hidden ? null : Math.round(g.getBoundingClientRect().bottom - r.bottom),
                    spill: Math.round(Math.max(...kids.map((k) => k.getBoundingClientRect().bottom)) - r.bottom),
                    inside: b.scrollHeight - b.clientHeight,
                    broken,
                };
            }, id);
        const resize = async (id, dir, dx, dy) => {
            await center(page, id);
            const e = await page.locator(`#${id} > .panel-edge[data-dir="${dir}"]`).boundingBox();
            await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
            await page.mouse.down();
            await page.mouse.move(e.x + e.width / 2 + dx, e.y + e.height / 2 + dy, { steps: 10 });
            await frames(page);
            const during = await state(id);
            await page.mouse.up();
            await sleep(400);
            return [during, await state(id)];
        };
        // Made wider: the live edge, the ghost and where it lands agree (the card used to snap back to 900px)
        const [wide, landed] = await resize('socials', 'e', 200, 0);
        assert.deepEqual([wide.right, landed.right], [wide.ghost, wide.ghost], 'the card made wider: live edge, ghost, landed edge');
        // Squeezed from its corner as far as it goes: its title keeps its words, nothing spills or scrolls inside
        for (const id of ['socials', 'promo']) {
            const [during, after] = await resize(id, 'se', -1100, -700);
            assert.deepEqual(
                [during.broken, during.spill <= 2, after.broken, after.spill <= 0, after.inside <= 1],
                [false, true, false, true, true],
                `${id} squeezed: [title broken mid-drag, holding all mid-drag, title broken, held all it holds, nothing scrolls inside] ${JSON.stringify([during, after])}`,
            );
        }
        // Narrowed from its side, Finance's buttons and chart wrap taller, and it grows as the edge moves,
        // its ghost with it; made wide again it hugs what it holds again, no blank band
        const start = await cells(page, 'finance');
        const [fin, finLanded] = await resize('finance', 'e', -1100, 0);
        assert.deepEqual(
            [fin.broken, fin.spill <= 2, fin.below >= 0 && fin.below < 40, finLanded.broken, finLanded.inside <= 1],
            [false, true, true, false, true],
            `Finance narrowed: [title broken mid-drag, holding all mid-drag, ghost holding it mid-drag, title broken, nothing scrolls inside] ${JSON.stringify([fin, finLanded])}`,
        );
        const [back] = await resize('finance', 'e', 1100, 0);
        assert.deepEqual(
            [await cells(page, 'finance'), back.below >= 0 && back.below < 40],
            [start, true],
            `Finance made wide again: [its cells, ghost holding it mid-drag] ${JSON.stringify(back)}`,
        );
        // And by the keyboard, a column a press: each press that wraps what it holds taller grows it to hold it
        await center(page, 'amazonian');
        await page.focus('#amazonian > .panel-edge[data-dir="se"]');
        const presses = [];
        for (let i = 0; i < 24; i++) {
            await page.keyboard.press('ArrowLeft');
            await sleep(250);
            presses.push({ w: (await cells(page, 'amazonian'))[2], ...(await state('amazonian')) });
            if (presses.length > 1 && presses.at(-1).w === presses.at(-2).w) break;
        }
        const narrow = presses.at(-1);
        for (let i = 0; i < 24; i++) await page.keyboard.press('ArrowRight'); // wide again, it hugs what it holds again
        await sleep(400);
        assert.deepEqual(await cells(page, 'amazonian'), [1, 71, 24, 17], 'Amazonian made wide again by keys');
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown'); // taller than it holds, as asked
        await sleep(400);
        assert.equal((await cells(page, 'amazonian'))[3], 20, 'Amazonian made taller by keys');
        for (let i = 0; i < 24; i++) await page.keyboard.press('ArrowUp');
        await sleep(400);
        const amz = await state('amazonian');
        assert.deepEqual(
            [narrow.broken, presses.filter((s) => s.inside > 1).map((s) => `${s.w} wide: ${s.inside}px`), amz.inside <= 1],
            [false, [], true],
            `Amazonian squeezed by keys: [title broken at its narrowest, presses it scrolled inside after, scrolls inside made shortest]`,
        );
        return errors;
    },
    async "a panel marked data-tall on a board that isn't is as tall as what it holds, and a visitor can stretch it there past the screen"(browser) {
        const all = [];
        const devcore = (page) =>
            page.evaluate(() => {
                const p = document.getElementById('dev-core'),
                    b = p.querySelector('.panel-body');
                return { h: +p.style.getPropertyValue('--h'), past: p.offsetHeight > innerHeight, over: b.scrollHeight - b.clientHeight };
            });
        // Nexus's Dev Core holds more than these screens: it shows whole, where the board's other panels stop at a screen
        for (const opts of [{ viewport: { width: 1440, height: 900 } }, { ...FOLD, viewport: { width: 901, height: 700 } }, PHONE]) {
            const { page, errors } = await open(browser, opts);
            all.push(...errors);
            const d = await devcore(page);
            assert.deepEqual(
                [d.past, d.over <= 1],
                [true, true],
                `${opts.viewport.width}px: Dev Core ${d.past ? '' : 'no taller than the screen, '}scrolls ${d.over}px inside`,
            );
            const capped = await page.evaluate(() =>
                [...document.querySelectorAll('.board > .panel:not(#dev-core)')].filter((p) => p.offsetHeight > innerHeight + 1).map((p) => p.id),
            );
            assert.deepEqual(capped, [], `${opts.viewport.width}px: panels taller than the screen`);
            await page.context().close();
        }
        // Made shorter than the screen, then stretched: it passes the screen and stops where what it holds ends
        const { page, errors } = await open(browser, { viewport: { width: 1440, height: 900 } });
        all.push(...errors);
        const whole = (await devcore(page)).h;
        await page.focus('#dev-core .panel-edge[data-dir="se"]');
        for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowUp');
        assert.ok((await devcore(page)).over > 1, 'shrunk: nothing scrolls inside');
        for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown');
        await sleep(300);
        const d = await devcore(page);
        assert.deepEqual([d.h, d.past, d.over <= 1], [whole, true, true], `stretched to ${d.h} rows (whole: ${whole}), scrolling ${d.over}px`);
        return all;
    },
    async 'on a tall board a panel is as tall as what it holds, past one screen, so nothing scrolls inside it'(browser) {
        const all = [];
        for (const opts of [PHONE, { ...FOLD, viewport: { width: 901, height: 700 } }]) {
            const { page, errors } = await open(browser, opts, { path: '/thelounge.html' });
            all.push(...errors);
            const picks = await page.evaluate(() => {
                const p = document.getElementById('picks'),
                    b = p.querySelector('.panel-body');
                return { tall: p.offsetHeight > innerHeight, over: b.scrollHeight - b.clientHeight };
            });
            assert.ok(picks.tall, `${opts.viewport.width}px: Picks is no taller than the screen`);
            assert.ok(picks.over <= 1, `${opts.viewport.width}px: Picks scrolls ${picks.over}px inside`);
            // Hidden, then the page reloaded, then brought back: still as tall as what it holds
            await page.evaluate(() => document.querySelector('#picks .panel-close').click());
            await page.reload({ waitUntil: 'load' });
            await sleep(600);
            await page.evaluate(() => [...document.querySelectorAll('.board-menu button')].find((b) => b.textContent.includes('Picks')).click());
            await sleep(300);
            const back = await page.evaluate(() => {
                const b = document.querySelector('#picks .panel-body');
                return b.scrollHeight - b.clientHeight;
            });
            assert.ok(back <= 1, `${opts.viewport.width}px: brought back after a reload, Picks scrolls ${back}px inside`);
            await page.context().close();
        }
        return all;
    },
    async 'on a tall board, a resize while the panel still glides carries on from where it is'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html', motion: 'no-preference' });
        await center(page, 'sandspiel');
        // Both presses and both readings in the page, so a busy machine can't stretch the gap between them
        const [before, after] = await page.evaluate(
            () =>
                new Promise((done) => {
                    const corner = document.querySelector('#sandspiel .panel-edge[data-dir="se"]'),
                        width = () => document.getElementById('sandspiel').getBoundingClientRect().width;
                    const press = () => corner.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
                    press();
                    setTimeout(() => {
                        const a = width();
                        press();
                        done([a, width()]);
                    }, 100);
                }),
        );
        assert.ok(Math.abs(after - before) < 8, `it jumped ${Math.round(before - after)}px`);
        return errors;
    },
    async 'Lounge: the hero sits where it did, the bar under it taking none of its room, and a #link lands with room above'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
        const top = () => page.evaluate(() => document.querySelector('.hero h1').getBoundingClientRect().top);
        const withBar = await top();
        await page.evaluate(() => document.querySelector('[data-board-bar="lounge"]').style.setProperty('display', 'none'));
        assert.equal(withBar, await top(), 'the bar moves the hero');
        await page.goto(base + '/thelounge.html#discord', { waitUntil: 'load' });
        await sleep(400);
        const room = await page.evaluate(() => document.querySelector('#discord .section-title').getBoundingClientRect().top);
        // The page asks for 4.5rem above the box; one further up may still change by a row (32px) as the site's fonts come in
        assert.ok(room >= 40, `#discord's title lands ${Math.round(room)}px from the top`);
        return errors;
    },
    async "a malformed smaller tier's cells flow that tier instead"(browser) {
        // Spoilt as the parser adds it, before board.js reads it
        const { page, errors } = await open(browser, FOLD, {
            path: '/thelounge.html',
            init: () => {
                new MutationObserver((_, o) => {
                    const d = document.getElementById('discord');
                    if (d) {
                        d.setAttribute('data-mid', '1 2 12');
                        o.disconnect();
                    }
                }).observe(document, { childList: true, subtree: true });
            },
        });
        const bad = await page.evaluate(() =>
            [...document.querySelectorAll('.board > .panel')]
                .filter((p) => ['x', 'y', 'w', 'h'].some((k) => !(+p.style.getPropertyValue('--' + k) > 0)))
                .map((p) => p.id),
        );
        assert.deepEqual(bad, [], 'cells that are not numbers');
        const half = await page.evaluate(() =>
            ['sites-mind-bending', 'sites-archives'].map((id) => +document.getElementById(id).style.getPropertyValue('--w')),
        );
        assert.deepEqual(half, [6, 6], 'the tier did not flow');
        return errors;
    },
    async 'a clear board frames a hovered panel, leaves nothing behind a click, hides its grab dots at rest, and a carried panel the page dressed still glows'(
        browser,
    ) {
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
        const state = (id) =>
            page.evaluate((id) => {
                const p = document.getElementById(id),
                    s = getComputedStyle(p);
                return {
                    border: s.borderTopColor,
                    glow: s.boxShadow,
                    tools: getComputedStyle(p.querySelector('.panel-tools')).opacity,
                    dots: getComputedStyle(p.querySelector('.panel-dots'), '::before').opacity,
                };
            }, id);
        await center(page, 'interesting');
        await page.click('#interesting .filter-btn[data-category="all"]'); // a click: focus without a visible ring
        await page.mouse.move(2, 2);
        await settled(page.locator('#interesting'), true);
        const after = await state('interesting');
        assert.match(after.border, /\/ 0\)$|, 0\)$|transparent/, `a frame left behind by a click: ${after.border}`);
        assert.equal(after.tools, '0', 'controls left behind by a click');
        assert.equal(after.dots, '0', 'grab dots at rest');
        const head = await page.locator('#interesting .panel-head').boundingBox();
        await page.mouse.move(head.x + 200, head.y + 20);
        await settled(page.locator('#interesting'), true);
        const hovered = await state('interesting');
        assert.doesNotMatch(hovered.border, /\/ 0\)$|, 0\)$|transparent/, 'no frame when hovered');
        assert.equal(hovered.tools, '1', 'no controls when hovered');
        await page.mouse.move(2, 2);
        // Carried, a box the page dressed (a category, a meme) takes the board's full border and glow
        for (const id of ['sites-weird', 'meme-3']) {
            await center(page, id);
            const box = await page.locator(`#${id}`).boundingBox();
            await page.mouse.move(box.x + 60, box.y + 14);
            await page.mouse.down();
            await page.mouse.move(box.x + 70, box.y + 24);
            await page.mouse.move(box.x + 90, box.y + 60, { steps: 4 });
            const held = await state(id);
            await page.keyboard.press('Escape');
            await page.mouse.up();
            assert.match(held.glow, /0px 0px 0px 2px/, `${id}: no ring while carried: ${held.glow}`);
            assert.doesNotMatch(held.border, /\/ 0\.\d+\)$/, `${id}: a faint border while carried: ${held.border}`);
        }
        return errors;
    },
    async 'a clear board shows the sky at rest, a frame when a panel is reached for, and a glow while one is held'(browser) {
        const { ctx, page, errors } = await open(
            browser,
            { viewport: { width: 1300, height: 900 }, isMobile: true, hasTouch: true },
            { path: '/thelounge.html' },
        );
        assert.equal(await page.evaluate(() => matchMedia('(hover: none)').matches), true, 'not a touch screen');
        await center(page, 'game');
        const look = () =>
            page.evaluate(() => {
                const s = getComputedStyle(document.getElementById('game'));
                return { fill: s.backgroundColor, border: s.borderTopColor, glow: s.boxShadow };
            });
        await page.mouse.move(2, 2);
        await settled(page.locator('#game'), false);
        const rest = await look();
        assert.match(rest.fill, /\/ 0\)$|, 0\)$|transparent/, `a fill at rest: ${rest.fill}`);
        assert.match(rest.border, /\/ 0\)$|, 0\)$|transparent/, `a frame at rest: ${rest.border}`);
        // At rest on a touch screen the controls and grab dots are faint
        const faint = await page.evaluate(() =>
            ['.panel-tools', '.panel-edge[data-dir="se"]']
                .map((q) => getComputedStyle(document.querySelector(`#game ${q}`)).opacity)
                .concat(getComputedStyle(document.querySelector('#game .panel-dots'), '::before').opacity),
        );
        assert.deepEqual(faint, ['0.35', '0.35', '0.35'], 'touch controls at rest');
        // A tap leaves no frame (its hover would stick)
        const head = await page.locator('#game .panel-head').boundingBox();
        await page.touchscreen.tap(head.x + 300, head.y + 20);
        await settled(page.locator('#game'), false);
        const hovered = await look();
        assert.match(hovered.border, /\/ 0\)$|, 0\)$|transparent/, `a frame left by a tap: ${hovered.border}`);
        // A finger resting on the head: the panel charges a glow as it swells
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: head.x + 300, y: head.y + 20 }] });
        await sleep(250);
        const held = await page.evaluate(() => document.getElementById('game').classList.contains('is-holding'));
        await settled(page.locator('#game'), false);
        const glow = (await look()).glow;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.ok(held, 'the hold never began');
        assert.ok(glow !== 'none' && glow !== hovered.glow, `no glow of its own while held: ${glow}`);
        return errors;
    },
    async 'in a tier the engine flows, a list panel keeps its wide height'(browser) {
        // The Lounge without its own mid cells, as the parser adds each panel and before board.js reads it
        const { page, errors } = await open(browser, FOLD, {
            path: '/thelounge.html',
            init: () => {
                new MutationObserver((records) =>
                    records.forEach((r) => r.addedNodes.forEach((n) => n.matches?.('.panel') && n.removeAttribute('data-mid'))),
                ).observe(document, { childList: true, subtree: true });
            },
        });
        const got = await page.evaluate(() =>
            ['sites-fun', 'sites-beer'].map((id) => {
                const p = document.getElementById(id);
                return `${id} ${p.style.getPropertyValue('--h')} ${p.hasAttribute('data-mid') ? 'mid' : ''}`;
            }),
        );
        const want = await page.evaluate(() => ['sites-fun', 'sites-beer'].map((id) => `${id} ${document.getElementById(id).dataset.h} `));
        assert.deepEqual(got, want);
        return errors;
    },
    async "a list panel (data-scroll) keeps its cells' height, shows more when made taller, and Fit shows it all"(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
        await center(page, 'sites-fun');
        const look = () =>
            page.evaluate(() => {
                const p = document.getElementById('sites-fun'),
                    b = p.querySelector('.panel-body'),
                    box = b.getBoundingClientRect();
                return {
                    h: +p.style.getPropertyValue('--h'),
                    over: b.scrollHeight - b.clientHeight,
                    shown: [...b.querySelectorAll('.site-link')].filter((a) => a.getBoundingClientRect().bottom <= box.bottom).length,
                };
            }); // shown whole
        const start = await look();
        assert.equal(start.h, await page.evaluate(() => +document.getElementById('sites-fun').dataset.h), 'grown past its cells');
        assert.ok(start.over > 0, 'it holds no more than it shows');
        await page.focus('#sites-fun .panel-edge[data-dir="se"]');
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
        await frames(page);
        const taller = await look();
        assert.ok(taller.shown > start.shown, `taller, it shows ${taller.shown} links (${start.shown} before)`);
        await page.keyboard.press('Enter'); // Fit: everything it holds
        await frames(page);
        assert.ok((await look()).over <= 1, 'Fit leaves links scrolled out of view');
        return errors;
    },
    async "a finger resting on a panel's title, wobbling as fingers do, still lifts it"(browser) {
        const all = [];
        for (const [path, id] of [
            ['/nexus.html', 'stack'],
            ['/thelounge.html', 'picks'],
        ]) {
            // each shorter than the window, so its title is on screen
            const { ctx, page, errors } = await open(browser, { viewport: { width: 1300, height: 900 }, hasTouch: true }, { path });
            all.push(...errors);
            await center(page, id);
            const cdp = await ctx.newCDPSession(page);
            const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
            // On the title's text: the finger's implicit capture lands on the h2, and the hold hands it to the head
            const at = await page.evaluate((id) => {
                const r = document.createRange();
                r.selectNodeContents(document.querySelector(`#${id} > .panel-head h2`));
                const b = r.getBoundingClientRect();
                return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
            }, id);
            await touch('touchStart', [at]);
            await sleep(150);
            await touch('touchMove', [{ x: at.x + 2, y: at.y + 1 }]);
            await sleep(150);
            await touch('touchMove', [{ x: at.x + 1, y: at.y + 2 }]);
            await sleep(500);
            await touch('touchMove', [{ x: at.x + 160, y: at.y }]);
            await sleep(150);
            assert.equal(await arranging(page), true, `${path}: the panel dropped with the finger still down`);
            await touch('touchEnd', []);
            await sleep(300);
            assert.equal(await arranging(page), false, `${path}: lifting the finger ended nothing`);
            await page.context().close();
        }
        return all;
    },
    async 'Lounge: a category the filter left out is measured like the rest, so Show All brings it back whole'(browser) {
        const all = [];
        for (const opts of [PHONE, FOLD, { viewport: { width: 1100, height: 800 } }]) {
            // Read once its cells hold still: content arriving (the roster's fallback, the game's frame) re-measures
            const stillCells = async (page) => {
                let last = '',
                    same = 0;
                for (let i = 0; i < 40 && same < 4; i++) {
                    const now = String(await cells(page, 'sites-fun'));
                    same = now === last ? same + 1 : 0;
                    last = now;
                    await sleep(100);
                }
                return cells(page, 'sites-fun');
            };
            const fresh = await open(browser, opts, { path: '/thelounge.html' });
            const want = await stillCells(fresh.page);
            await fresh.ctx.close();
            // A visitor who left it on Weird Internet: the filter applies at load, before the board measures again
            const { page, errors } = await open(browser, opts, {
                path: '/thelounge.html',
                init: () => {
                    try {
                        localStorage.setItem('loungeFilter', 'weird');
                    } catch {
                        /* the game's frame, an error page here */
                    }
                },
            });
            all.push(fresh.errors, ...errors);
            await page.evaluate(() => document.querySelector('.filter-btn[data-category="all"]').click());
            // Its own width and height (where it sits also follows panels above it, measured as their content arrives)
            const [, , ...got] = await stillCells(page);
            assert.deepEqual(got, want.slice(2), `${opts.viewport.width}px`);
            await page.context().close();
        }
        return all.flat();
    },
    async "Lounge: a big title's collapsed bar holds its whole head, under reduced motion too"(browser) {
        // Reduced motion gives every property a 0.01ms transition, so the head reads its open size right after the class
        const { page, errors } = await open(browser, FOLD, { path: '/thelounge.html' });
        await page.evaluate(() =>
            ['picks', 'sandspiel', 'sites-fun'].forEach((id) => document.querySelector(`#${id} > :is(.panel-head, .panel-grab) .panel-collapse`).click()),
        );
        await frames(page);
        const spill = await page.evaluate(() =>
            ['picks', 'sandspiel', 'sites-fun'].flatMap((id) => {
                const p = document.getElementById(id),
                    head = p.querySelector('.panel-head').getBoundingClientRect(),
                    box = p.getBoundingClientRect();
                return head.bottom > box.bottom - 1 ? [`${id}: head ${(head.bottom - box.bottom + 1).toFixed(1)}px past its bar`] : [];
            }),
        );
        assert.deepEqual(spill, []);
        return errors;
    },
    async 'Lounge: the filter fades the other categories where they sit, and one comes up when pointed at'(browser) {
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
        const read = () =>
            page.evaluate(() =>
                [...document.querySelectorAll('.category-box')].map((p) => {
                    const r = p.getBoundingClientRect();
                    return `${p.dataset.category} ${Math.round(r.left)},${Math.round(r.top + scrollY)} ${(+getComputedStyle(p).opacity).toFixed(1)}`;
                }),
            );
        const pressed = () =>
            page.evaluate(() =>
                [...document.querySelectorAll('.filter-btn')]
                    .filter((b) => b.getAttribute('aria-pressed') === 'true')
                    .map((b) => b.dataset.category)
                    .join(),
            );
        const before = await read();
        await page.evaluate(() => document.querySelector('.filter-btn[data-category="fun"]').click());
        // Every box where it was (no hole, nothing moved up), Fun bright and the rest faded
        const faded = before.map((b) => b.replace(/ 1\.0$/, b.startsWith('fun ') ? ' 1.0' : ' 0.3'));
        assert.deepEqual(await becomes(read, faded), faded);
        assert.equal(await pressed(), 'fun');
        await center(page, 'sites-stats');
        await page.hover('#sites-stats .category-header');
        const opacity = (id) => page.evaluate((id) => getComputedStyle(document.getElementById(id)).opacity, id);
        assert.equal(await becomes(() => opacity('sites-stats'), '1'), '1', 'a faded box pointed at stays faded');
        await page.mouse.move(0, 0);
        assert.deepEqual(await becomes(read, faded), faded, 'left: faded again');
        // Reached by the keyboard, or carried, it comes up too
        await page.focus('#sites-weird .site-link');
        await page.keyboard.press('Tab');
        assert.equal(await becomes(() => opacity('sites-weird'), '1'), '1', 'a faded box with keyboard focus in it');
        assert.equal(await page.evaluate(() => document.activeElement.closest('.category-box')?.id), 'sites-weird');
        await page.evaluate(() => document.activeElement.blur());
        await center(page, 'sites-archives');
        const head = await page.locator('#sites-archives .panel-head').boundingBox();
        await page.mouse.move(head.x + 40, head.y + 20);
        await page.mouse.down();
        await page.mouse.move(head.x + 60, head.y + 30, { steps: 3 });
        assert.equal(await becomes(() => opacity('sites-archives'), '0.92'), '0.92', 'a faded box carried');
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await page.mouse.move(0, 0);
        assert.deepEqual(await becomes(read, faded), faded, 'let go: faded again');
        await page.evaluate(() => document.querySelector('.filter-btn[data-category="all"]').click());
        assert.deepEqual(await becomes(read, before), before);
        assert.equal(await pressed(), 'all');
        return errors;
    },
    async 'Lounge: a filter remembered from the last visit is on as the page opens, not fading in'(browser) {
        // Motion allowed, so the fade has its length; read in the first frame after the page's scripts ran
        const { page, errors } = await open(browser, WIDE, {
            path: '/thelounge.html',
            motion: 'no-preference',
            init: () => {
                try {
                    localStorage.setItem('loungeFilter', 'weird');
                } catch {
                    /* the game's frame, an error page here */
                }
                if (window === top)
                    document.addEventListener('DOMContentLoaded', () =>
                        requestAnimationFrame(() => {
                            window.__first = getComputedStyle(document.getElementById('sites-fun')).opacity;
                        }),
                    );
            },
        });
        assert.equal(await page.evaluate(() => window.__first), '0.3', 'Fun in the first frame');
        return errors;
    },
    async "Lounge: a collapsed section's title is cut short of its controls on a phone"(browser) {
        const all = [];
        for (const opts of [SMALL, PHONE]) {
            const { page, errors } = await open(browser, opts, { path: '/thelounge.html' });
            all.push(...errors);
            const ids = await page.evaluate(() => [...document.querySelectorAll('.section-panel')].map((p) => p.id));
            for (const id of ids) await page.evaluate((id) => document.querySelector(`#${id} > :is(.panel-head, .panel-grab) .panel-collapse`).click(), id);
            await frames(page);
            const hit = await page.evaluate(
                (ids) =>
                    ids.flatMap((id) => {
                        const head = document.querySelector(`#${id} > .panel-head`),
                            t = head.querySelector('h2').getBoundingClientRect(),
                            tools = head.querySelector('.panel-tools').getBoundingClientRect();
                        return t.right > tools.left + 1 || head.scrollWidth > head.clientWidth + 1
                            ? [`${id}: title to ${Math.round(t.right)}, tools from ${Math.round(tools.left)}`]
                            : [];
                    }),
                ids,
            );
            assert.deepEqual(hit, [], `${opts.viewport.width}px`);
            await page.context().close();
        }
        return all;
    },
    async "Lounge: nothing scrolls sideways or spills its card at any width, and the grids take the old page's columns"(browser) {
        const all = [];
        // The old page's columns (picks, games, each category's links) where the board must match them
        const old = { 1440: '4 3 311334', 1080: '2 4 242424', 901: '2 4 232323', 800: '2 4 131313', 725: '2 2 111111', 390: '2 2 111111' };
        // Where the old page's section content and boxes began; and the board's own breakpoint edges
        // (four games from 737px, four picks from 1137px, the narrow layout up to 725px)
        const edges = { 1440: [52, 52], 901: [32, 32], 390: [16, 16] };
        // The lists shown whole, every other one scrolling in its box: the old page's (mind-bending at 1000 and 1080px, beer from 1340, weird
        // from 1380), and more since its boxes start a few rows taller (Doshus, 2026-10-17)
        const whole = {
            800: 'mind-bending',
            901: 'mind-bending',
            1000: 'mind-bending beer',
            1080: 'mind-bending beer',
            1081: 'beer',
            1136: 'beer',
            1137: 'beer',
            1280: 'beer',
            1340: 'beer',
            1380: 'weird beer',
            1440: 'weird beer',
            1920: 'weird beer',
        };
        const bounds = {
            725: '2 2 narrow',
            726: '2 2 wide',
            736: '2 2 wide',
            737: '2 4 wide',
            1080: '2 4 wide',
            1081: '2 3 wide',
            1136: '2 3 wide',
            1137: '4 3 wide',
        };
        const { ctx, page, errors } = await open(browser, { viewport: { width: 1440, height: 800 } }, { path: '/thelounge.html' });
        all.push(...errors);
        for (const width of [
            320, 360, 390, 520, 640, 641, 700, 725, 726, 730, 736, 737, 746, 800, 901, 1000, 1080, 1081, 1136, 1137, 1280, 1340, 1380, 1440, 1920,
        ]) {
            await page.setViewportSize({ width, height: 800 });
            await sleep(350);
            const got = await page.evaluate(() => {
                const cols = (q) => getComputedStyle(q).gridTemplateColumns.split(' ').length;
                const side = [...document.querySelectorAll('.panel-body')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.parentElement.id);
                const spill = [...document.querySelectorAll('.favorite-card, .game-card')]
                    .filter((c) => {
                        const r = c.getBoundingClientRect();
                        return [...c.children].some((k) => {
                            const q = k.getBoundingClientRect();
                            return q.left < r.left - 0.5 || q.right > r.right + 0.5;
                        });
                    })
                    .map((c) => c.textContent.trim().split('\n')[0]);
                const edges = [
                    Math.round(document.querySelector('.embedded-game').getBoundingClientRect().left),
                    Math.round(document.getElementById('sites-fun').getBoundingClientRect().left),
                ];
                const narrow = getComputedStyle(document.querySelector('.sites-controls')).flexDirection === 'column' ? 'narrow' : 'wide';
                const whole = [...document.querySelectorAll('.category-box')]
                    .filter((p) => {
                        const b = p.querySelector('.panel-body');
                        return b.scrollHeight - b.clientHeight <= 1;
                    })
                    .map((p) => p.dataset.category)
                    .join(' ');
                return {
                    side,
                    spill,
                    edges,
                    narrow,
                    whole,
                    cols: `${cols(document.querySelector('.favorites-grid'))} ${cols(document.querySelector('.gaming-grid'))} ${[...document.querySelectorAll('.category-links')].map(cols).join('')}`,
                };
            });
            assert.deepEqual([got.side, got.spill], [[], []], `${width}px: sideways or spilling`);
            if (old[width]) assert.equal(got.cols, old[width], `${width}px: columns`);
            if (edges[width]) assert.deepEqual(got.edges, edges[width], `${width}px: where the content and a box start`);
            if (bounds[width]) assert.equal(`${got.cols.split(' ').slice(0, 2).join(' ')} ${got.narrow}`, bounds[width], `${width}px: picks, games, narrow`);
            assert.equal(got.whole, whole[width] ?? '', `${width}px: lists shown whole`);
        }
        await ctx.close();
        // With scrollbars that take room (Windows), as the old page had them: a half-width box keeps
        // its two link columns at 965px (Mind-Bending whole there, a few rows taller now), and Beer shows
        // whole in the band a 1366px laptop falls in
        const classic = inEdit(await chromium.launch({ ...LAUNCH, ignoreDefaultArgs: ['--hide-scrollbars'] }));
        try {
            const { page, errors } = await open(classic, { viewport: { width: 965, height: 800 } }, { path: '/thelounge.html' });
            all.push(...errors);
            for (const [width, want] of [
                [965, '232323 mind-bending'],
                [1355, '211224 beer'],
            ]) {
                await page.setViewportSize({ width, height: 800 });
                await sleep(350);
                assert.ok(
                    await page.evaluate(() => innerWidth - document.documentElement.clientWidth > 0),
                    `${width}px: no scrollbar taking room, so it tests nothing`,
                );
                assert.equal(
                    await page.evaluate(
                        () =>
                            `${[...document.querySelectorAll('.category-links')].map((q) => getComputedStyle(q).gridTemplateColumns.split(' ').length).join('')} ${[
                                ...document.querySelectorAll('.category-box'),
                            ]
                                .filter((p) => {
                                    const b = p.querySelector('.panel-body');
                                    return b.scrollHeight - b.clientHeight <= 1;
                                })
                                .map((p) => p.dataset.category)
                                .join(' ')}`,
                    ),
                    want,
                    `${width}px with classic scrollbars: link columns, lists shown whole`,
                );
            }
        } finally {
            await classic.close();
        }
        return all;
    },
    async 'a panel the page sets in from its cells (--inset): the ghost frames it, a drag reads from its frame, a resize stops at its landing edge'(browser) {
        const all = [];
        const rect = (page, sel) =>
            page.evaluate((sel) => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return [Math.round(r.left), Math.round(r.right)];
            }, sel);
        // Grabs a panel by its head and starts carrying it (dir: which way the nudge goes)
        const grab = async (page, id, dir = 1) => {
            const h = await page.locator(`#${id} > .panel-head`).boundingBox();
            await page.mouse.move(h.x + 40, h.y + 20);
            await page.mouse.down();
            await page.mouse.move(h.x + 40 + 4 * dir, h.y + 20);
            await frames(page);
            return h;
        };
        // A Lounge box sits in by a section panel's edge above a phone, a section panel out by it on
        // one. A drag that read a frame's side off by that edge would take 0.55 of a cell past half
        // toward the board's edge (a box rightward, a section panel leftward, so it starts at the right)
        for (const [opts, id, dir] of [
            [WIDE, 'sites-fun', 1],
            [{ viewport: { width: 390, height: 844 } }, 'interesting', -1],
        ]) {
            const { page, errors } = await open(browser, opts, { path: '/thelounge.html' });
            all.push(...errors);
            await center(page, id);
            if (dir < 0) {
                // as narrow as it goes (its title's longest word holds it at 4 of 6 columns), at the right
                await page.focus(`#${id} > .panel-edge[data-dir="se"]`);
                for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
                await page.focus(`#${id} > :is(.panel-head, .panel-grab) .panel-grip`);
                for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
                await sleep(300);
                await center(page, id);
            }
            const start = await cells(page, id),
                frame = await rect(page, `#${id}`);
            if (dir < 0) assert.deepEqual([start[0], start[2]], [3, 4], `${id} made narrow at the right`);
            const cw = await page.evaluate(() => {
                const b = document.querySelector('.board');
                return b.clientWidth / +getComputedStyle(b).getPropertyValue('--cols');
            });
            const h = await grab(page, id, dir);
            assert.deepEqual(await rect(page, '.board-ghost'), frame, `${opts.viewport.width}px: the ghost frames ${id} where it sits`);
            await page.mouse.move(h.x + 40 + cw * 0.55 * dir, h.y + 20, { steps: 4 }); // just past half a cell: no snap yet
            await frames(page);
            await page.mouse.up();
            await sleep(300);
            assert.deepEqual(await cells(page, id), start, `${opts.viewport.width}px: a drag of 0.55 of a cell moved ${id}`);
            await page.context().close();
        }
        // An inset in a font's units frames the same spot too (the ghost copies it computed, in px)
        {
            const { page, errors } = await open(browser);
            all.push(...errors);
            await page.evaluate(() => {
                const p = document.getElementById('stack');
                p.style.fontSize = '24px';
                p.style.setProperty('--inset', '1em');
            });
            await center(page, 'stack');
            const frame = await rect(page, '#stack');
            await grab(page, 'stack');
            assert.deepEqual(await rect(page, '.board-ghost'), frame, 'an inset of 1em: the ghost frames the panel where it sits');
            await page.mouse.up();
            await page.context().close();
        }
        // Resized past the board's edge: the live edge stops where the ghost ends and the panel lands
        const { page, errors } = await open(browser, WIDE, { path: '/thelounge.html' });
        all.push(...errors);
        await center(page, 'sites-fun');
        const e = await page.locator('#sites-fun .panel-edge[data-dir="e"]').boundingBox();
        await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
        await page.mouse.down();
        await page.mouse.move(e.x + 2000, e.y + e.height / 2, { steps: 6 });
        await frames(page);
        const during = [(await rect(page, '#sites-fun'))[1], (await rect(page, '.board-ghost'))[1]];
        await page.mouse.up();
        await sleep(400);
        assert.deepEqual([...during, (await rect(page, '#sites-fun'))[1]], Array(3).fill(during[1]), 'live edge, ghost and landed edge');
        return all;
    },
    async 'Lounge: a section or category title centers on its panel, clear of the tools, at any width'(browser) {
        const all = [];
        for (const opts of [WIDE, { viewport: { width: 1280, height: 800 } }, FOLD, PHONE, SMALL]) {
            const { page, errors } = await open(browser, opts, { path: '/thelounge.html' });
            all.push(...errors);
            const off = await page.evaluate(() =>
                [...document.querySelectorAll('.panel-head > :is(.section-title, .category-header)')].flatMap((t) => {
                    const p = t.closest('.panel').getBoundingClientRect(),
                        tools = t.parentElement.querySelector('.panel-tools').getBoundingClientRect();
                    const r = document.createRange();
                    r.selectNodeContents(t);
                    const text = r.getBoundingClientRect(),
                        id = t.closest('.panel').id,
                        out = [];
                    const shift = text.left + text.width / 2 - (p.left + p.width / 2);
                    if (Math.abs(shift) > 1.5) out.push(`${id}: ${Math.round(shift)}px off center`);
                    if (
                        [...r.getClientRects()].some(
                            (l) => l.left < tools.right - 1 && tools.left < l.right - 1 && l.top < tools.bottom - 1 && tools.top < l.bottom - 1,
                        )
                    )
                        out.push(`${id}: under the tools`);
                    // A narrow head (32rem or less) gives its title the whole width: one that fits there takes one line
                    const head = getComputedStyle(t.parentElement),
                        room = t.parentElement.clientWidth - parseFloat(head.paddingLeft) - parseFloat(head.paddingRight);
                    const lines = new Set([...r.getClientRects()].map((l) => Math.round(l.top))).size;
                    t.style.whiteSpace = 'nowrap';
                    const one = r.getBoundingClientRect().width;
                    t.style.removeProperty('white-space');
                    if (room <= 512 && one <= room && lines > 1) out.push(`${id}: ${lines} lines though ${Math.round(one)}px fits in ${Math.round(room)}px`);
                    // A section's title is as wide as its words, so its gradient runs across them
                    if (t.matches('.section-title') && lines === 1 && t.getBoundingClientRect().width - text.width > 2)
                        out.push(`${id}: title ${Math.round(t.getBoundingClientRect().width)}px wide for ${Math.round(text.width)}px of words`);
                    return out;
                }),
            );
            assert.deepEqual(off, [], `${opts.viewport.width}px: ${off.join('; ')}`);
            await page.context().close();
        }
        return all;
    },
    // ─── Browse and Edit (UI-SPEC § Browse and Edit) ───
    async 'browse mode: no controls, no drag, no resize, and a collapsed panel still opens'(browser) {
        const { page, errors } = await open(browser, WIDE, { browse: true });
        await center(page, 'stack');
        assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-board-edit')), false);
        const seen = () =>
            page.evaluate(() => {
                const vis = (sel) =>
                    [...document.querySelectorAll(sel)].filter((n) => {
                        const c = getComputedStyle(n);
                        return c.visibility !== 'hidden' && c.pointerEvents !== 'none' && c.display !== 'none';
                    }).length;
                return {
                    tools: vis('.panel-tools'),
                    dots: vis('.panel-dots'),
                    edges: vis('.panel-edge'),
                    grab: vis('.panel-grab'),
                    close: vis('.panel-close'),
                    add: vis('.board-bar > .board-add'),
                    cursor: getComputedStyle(document.querySelector('#stack > .panel-head')).cursor,
                };
            });
        assert.deepEqual(await seen(), { tools: 0, dots: 0, edges: 0, grab: 0, close: 0, add: 0, cursor: 'default' });
        const before = await cells(page, 'stack');
        await drag(page, '#stack .panel-head', 200, 0);
        assert.deepEqual(await cells(page, 'stack'), before, 'a drag in browse moves nothing');
        assert.equal(await saved(page), null);
        // Collapsed in Edit, then back to browse: ▾ is the one control left, and it opens the panel
        await page.click('.board-edit');
        await page.click('#stack .panel-collapse');
        await sleep(300);
        await page.click('.board-edit');
        assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-board-edit')), false);
        const open1 = await page.evaluate(() => {
            const vis = (n) => {
                const c = getComputedStyle(n);
                return c.visibility !== 'hidden' && c.pointerEvents !== 'none';
            };
            const q = (s) => document.querySelector('#stack > .panel-head ' + s);
            return {
                collapse: vis(q('.panel-collapse')),
                close: vis(q('.panel-close')),
                grip: vis(q('.panel-grip')),
                collapsed: document.getElementById('stack').classList.contains('is-collapsed'),
            };
        });
        assert.deepEqual(open1, { collapse: true, close: false, grip: false, collapsed: true });
        await page.click('#stack .panel-collapse');
        await sleep(300);
        assert.equal(await page.evaluate(() => document.getElementById('stack').classList.contains('is-collapsed')), false, 'the panel opened in browse');
        return errors;
    },
    async 'Edit layout sets data-board-edit and aria-pressed; Escape leaves, except mid-drag'(browser) {
        const { page, errors } = await open(browser, WIDE, { browse: true });
        const state = () =>
            page.evaluate(() => ({
                on: document.documentElement.hasAttribute('data-board-edit'),
                text: document.querySelector('.board-edit').textContent,
                pressed: document.querySelector('.board-edit').getAttribute('aria-pressed'),
            }));
        assert.equal(await page.locator('.board-edit').count(), 1, "one button, on the page board's bar");
        assert.equal(await page.locator('.panel .board-edit').count(), 0);
        assert.deepEqual(await state(), { on: false, text: 'Edit layout', pressed: 'false' });
        await page.click('.board-edit');
        assert.deepEqual(await state(), { on: true, text: 'Done', pressed: 'true' });
        await page.click('.board-edit');
        assert.deepEqual(await state(), { on: false, text: 'Edit layout', pressed: 'false' });
        await page.click('.board-edit');
        await center(page, 'stack');
        await drag(page, '#stack .panel-head', 200, 0, { before: () => page.keyboard.press('Escape') });
        assert.equal((await state()).on, true, 'Escape that cancels a drag leaves Edit on');
        await page.keyboard.press('Escape');
        assert.deepEqual(await state(), { on: false, text: 'Edit layout', pressed: 'false' });
        return errors;
    },
    async "Edit: a headed card's [▾] [✕] sit top right, a headless card's ✕ top left"(browser) {
        const { page, errors } = await open(browser);
        await center(page, 'stack');
        const box = (sel) =>
            page.evaluate((sel) => {
                const r = document.querySelector(sel).getBoundingClientRect();
                return { l: r.left, r: r.right, t: r.top, b: r.bottom };
            }, sel);
        const panel = await box('#stack'),
            col = await box('#stack > .panel-head .panel-collapse'),
            x = await box('#stack > .panel-head .panel-close');
        assert.ok(col.l > panel.l + (panel.r - panel.l) / 2 && x.l > col.r - 1, 'collapse then ✕, both on the right');
        assert.ok(x.r <= panel.r && x.t >= panel.t && x.b <= panel.t + 80, 'inside the head, top right');
        assert.ok(col.r <= x.l + 1, 'no overlap between the two');
        const heads = await page.evaluate(() => [...document.querySelectorAll('.panel > .panel-grab')].length);
        assert.ok(heads > 0, 'the page has a headless card');
        const both = await page.evaluate(() => {
            const g = document.querySelector('.panel-media > .panel-grab'),
                p = g.parentElement,
                pr = p.getBoundingClientRect(),
                xr = g.querySelector('.panel-close').getBoundingClientRect(),
                gr = g.querySelector('.panel-grip').getBoundingClientRect();
            return { left: xr.left - pr.left, mid: (pr.right - pr.left) / 2, top: xr.top - pr.top, gripBelow: gr.top >= xr.top, id: p.id };
        });
        assert.ok(both.left < both.mid && both.top < 24, 'headless ✕ is top-left: ' + JSON.stringify(both));
        return errors;
    },
};

void (async () => {
    const server = await serve();
    base = `http://127.0.0.1:${server.address().port}`;
    const browser = inEdit(await chromium.launch(LAUNCH));
    let failed = 0,
        ran = 0;
    for (const [name, test] of Object.entries(TESTS)) {
        if (process.env.ONLY && !name.includes(process.env.ONLY)) continue; // ONLY=<part of a name> runs just those
        ran++;
        try {
            const errors = await test(browser);
            assert.deepEqual(errors, [], 'page errors');
            console.log('PASS ', name);
        } catch (e) {
            failed++;
            console.log('FAIL ', name, '\n      ', e.message.split('\n')[0]);
        }
        for (const ctx of browser.contexts()) await ctx.close();
    }
    await browser.close();
    server.close();
    if (!ran) ((failed = 1), console.log(`ONLY=${process.env.ONLY} matches no case`));
    console.log(failed ? `\n${failed} failed` : '\nall board tests passed');
    process.exitCode = failed ? 1 : 0;
})();
