#!/usr/bin/env node
// Zephyy's chat in a real browser: what tests/chatorb-client.cjs cannot see, since its page has no layout.
// Run: bun run test, or bun tests/chat.cjs alone, ENGINE=webkit or firefox as in engine.cjs; ONLY=<part of a name> runs just
// those.
const assert = require('node:assert/strict');
const { devices } = require('playwright');
const { serve } = require('../scripts/serve.js');
const { engine, launch } = require('./engine.cjs');

const WIDE = { viewport: { width: 1280, height: 860 } };
// An iPhone: there the player replaces the clip's element with a copy, and it knows one by its user agent (open())
const PHONE = { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The cases bring memes of their own, whose sizes they know: one gray second each, 270x480 and 480x270 (ffmpeg, VP8), and a
// picture of 600x750
const CLIP = {
    tall: 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAL9EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggLn7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAj0AAAAAAABZUrmvZrgEAAAAAAABQ14EBc8WIOUTZj8Vx/SCcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QdzWUA4JKwggEOuoIB4JqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn+nNzn2PAgGfImUWjh0VOQ09ERVJEh4xMYXZmNjMuMS4xMDJzc9VjwItjxYg5RNmPxXH9IGfIoEWjh0VOQ09ERVJEh5NMYXZjNjMuMS4xMDIgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMS4wMDAwMDAwMDAAH0O2dUEu54EAo0D8gQAAgHAdAJ0BKg4B4AEARwiFhYiFhIgCAgAGFgYde3Nk5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5vAA/mgAo6qBAfQAUQQABxDkABgAGFgv9Bf6BgYL/QMACIAFYdg1E4lYV4g5ug1EzAAcU7trkbuPs4EAt4r3gQHxggGz8IED',
    wide: 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAL9EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggLn7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAj0AAAAAAABZUrmvZrgEAAAAAAABQ14EBc8WIvcs6BhQk9ZKcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QdzWUA4JKwggHguoIBDpqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn+nNzn2PAgGfImUWjh0VOQ09ERVJEh4xMYXZmNjMuMS4xMDJzc9VjwItjxYi9yzoGFCT1kmfIoEWjh0VOQ09ERVJEh5NMYXZjNjMuMS4xMDIgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMS4wMDAwMDAwMDAAH0O2dUEu54EAo0D8gQAAgHAdAJ0BKuABDgEARwiFhYiFhIgCAgAGFgYde3Nk5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5vAA/mgAo6qBAfQAUQQABxDkABgAGFgv9Bf6BgYL/QMACIAEABQLapMFC9ZNEwb7EgAcU7trkbuPs4EAt4r3gQHxggGz8IED',
};
const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750"><rect width="600" height="750" fill="gray"/></svg>';

let base;
// A page with its chat open; a file of the stash takes `wait` ms to come, `history` is what the server has of the chat,
// and without `player` the video player does not load
async function open(browser, opts = WIDE, { path = '/', wait = 0, history, player = true } = {}) {
    const ctx = await browser.newContext(opts);
    await ctx.route(
        (url) => !url.href.startsWith(base),
        (r) => r.abort(),
    ); // nothing leaves the machine
    await ctx.route('**/assets/memes/*', async (r) => {
        await sleep(wait);
        const clip = /(tall|wide)\.webm$/.exec(r.request().url());
        if (clip) return r.fulfill({ contentType: 'video/webm', body: Buffer.from(CLIP[clip[1]], 'base64') });
        return r.fulfill(/\.png$/.test(r.request().url()) ? { contentType: 'image/svg+xml', body: PICTURE } : { status: 404 });
    });
    if (!player) await ctx.route('**/vendor/videojs/**', (r) => r.abort());
    if (opts === PHONE) await ctx.addInitScript(() => delete Navigator.prototype.userAgentData); // which would say Chromium
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base + path, { waitUntil: 'load' });
    if (history) {
        await page.addStyleTag({ content: '.zp-chat-msg { animation-play-state: paused }' }); // until settled(), as on a busy machine
        await page.evaluate((lines) => {
            const rows = lines.map((content, i) => [`row${i}`, { role: i % 2 ? 'assistant' : 'user', content, timestamp: Date.now() - 1e6 + i }]);
            window.__zpConnect = async () => ({ loadHistory: async () => ({ exists: () => true, val: () => Object.fromEntries(rows) }) });
        }, history);
    }
    await page.focus('#zp-orb-demo[tabindex="0"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector(history ? `.zp-chat-msg:nth-child(${history.length})` : '.zp-starter-chip');
    return { page, errors };
}
// A message of hers, as the realtime client hands it to the chat
let key = 0;
const say = (page, content) =>
    page.evaluate(
        ([key, content]) =>
            window.dispatchEvent(new CustomEvent('zephyy-msg', { detail: { key, role: 'assistant', content, timestamp: Date.now(), type: 'text' } })),
        [`test${key++}`, content],
    );
const chat = (page) => page.locator('#zp-chat-messages');
// Two frames: a page hears of a scroll in the next one
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// The panel and each message grow into their place: have them there at once, all in the same moment
const settled = async (page) => {
    await page.evaluate(() => {
        const parts = [...document.querySelectorAll('#zp-chat-panel, .zp-chat-msg')];
        for (const a of parts.flatMap((el) => el.getAnimations())) a.finish();
    });
    await frames(page);
};
// Once n pictures and clips have their size
const sized = (page, n) =>
    page.waitForFunction(
        (n) => [...document.querySelectorAll('#zp-chat-messages :is(img, video)')].filter((m) => m.naturalWidth || m.videoWidth).length === n,
        n,
    );
// How far the list is from its end
const fromEnd = (page) => chat(page).evaluate((l) => Math.round(l.scrollHeight - l.clientHeight - l.scrollTop) + 0); // -0 is 0
// Three looks: one can fall between something growing and the frame that answers it
const atEnd = async (page, what) => {
    let left;
    for (let n = 0; n < 3 && !(left < 2); n++) {
        await settled(page);
        left = await fromEnd(page);
    }
    assert.ok(left < 2, `${what}: ${left} px from the end`);
};
// Moved by hand until it is where `there` says and the page has heard of it; again if a busy machine loses the turn of a wheel
const up = (left) => left > 24;
const down = (left) => left <= 2;
const move = async (page, hand, there) => {
    await chat(page).hover();
    for (let n = 0; n < 90; n++) {
        if (n % 15 === 0) await hand();
        await sleep(100);
        if (there(await fromEnd(page))) return frames(page);
    }
    throw new Error('the hand does not move the list');
};

const TESTS = {
    'the keyboard sees one strong ring on everything in the chat, whole and at once, and the mouse none': async (browser) => {
        for (const path of ['/', '/zephyy']) {
            const { page, errors } = await open(browser, WIDE, { path });
            for (let i = 0; i < 9; i++) await say(page, `Line ${i}, with [a link](https://example.com/${i})`);
            const seen = [];
            for (let i = 0; i < 40 && seen.at(-1)?.id !== 'zp-orb-demo'; i++) {
                await page.keyboard.press(i ? 'Shift+Tab' : 'Tab');
                seen.push(
                    await page.evaluate(() => {
                        const el = document.activeElement,
                            css = getComputedStyle(el);
                        return {
                            id: el.id,
                            chat: !!el.closest('#zp-orb-demo, #zp-chat-panel'),
                            what: `${el.tagName} #${el.id}.${el.className}`,
                            ring: `${css.outlineStyle} ${css.outlineWidth}`,
                            color: css.outlineColor,
                            moves: parseFloat(css.transitionDuration) ? css.transitionProperty : '',
                        };
                    }),
                );
                if (/BODY|HTML/.test(seen.at(-1).what)) break;
            }
            const inside = seen.filter((s) => s.chat);
            assert.ok(inside.length > 5, `Tab reaches the chat's controls: ${JSON.stringify(seen)}`);
            for (const s of inside) {
                assert.equal(s.ring, 'solid 2px', `${path} ${s.what}`);
                assert.doesNotMatch(s.color, /\//, `${path} ${s.what}: full strength`);
                assert.doesNotMatch(s.moves, /all|outline/, `${path} ${s.what}: the ring is there at once`);
            }
            assert.equal(new Set(inside.map((s) => s.color)).size, 1, `${path}: one color`);
            await page.click('#zp-chat-refresh');
            assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none', 'no ring for a click');
            assert.deepEqual(errors, []);
        }
    },

    'a clip is a player: its own shape, icons on its controls, the play button in the middle, full screen and back': async (browser) => {
        for (const [opts, sizes] of [
            [WIDE, { tall: [169, 300], wide: [420, 236] }],
            [PHONE, { tall: [169, 300], wide: null }],
        ])
            for (const shape of ['tall', 'wide']) {
                const { page, errors } = await open(browser, opts);
                await say(page, `Here you go ![meme](/assets/memes/${shape}.webm)`);
                await page.waitForFunction(
                    () => document.querySelector('#zp-chat-messages .vjs-big-play-button') && document.querySelector('#zp-chat-messages video').videoWidth,
                );
                // The player takes the clip's shape a moment after the browser knows it; one that never does is named below
                const shaped = () => {
                    const { width, height } = document.querySelector('#zp-chat-messages div.video-js').getBoundingClientRect(),
                        { videoWidth, videoHeight } = document.querySelector('#zp-chat-messages video');
                    return Math.abs(width / height - videoWidth / videoHeight) < 0.02;
                };
                await page.waitForFunction(shaped, null, { timeout: 5000 }).catch(() => {});
                await settled(page);
                const look = () =>
                    page.evaluate(() => {
                        const box = (el) => el.getBoundingClientRect(),
                            player = document.querySelector('#zp-chat-messages div.video-js'),
                            p = box(player),
                            clip = box(player.querySelector('video')),
                            play = box(player.querySelector('.vjs-big-play-button'));
                        return {
                            player: [Math.round(p.width), Math.round(p.height)],
                            clip: [clip.x - p.x, clip.y - p.y, clip.width, clip.height].map((n) => Math.round(n) + 0),
                            off: [play.x + play.width / 2 - p.x - p.width / 2, play.y + play.height / 2 - p.y - p.height / 2].map((n) =>
                                Math.abs(Math.round(n)),
                            ),
                            controls: [...player.querySelectorAll('.vjs-big-play-button, .vjs-control-bar button')]
                                .filter((b) => box(b).width)
                                .map((b) => ({
                                    name: b.title || b.className,
                                    icon: Math.round(box(b.querySelector('svg') || b.querySelector('span')).width),
                                    svg: !!document.querySelector(b.querySelector('svg use')?.getAttribute('href') ?? '#none'),
                                    inside: box(b).right <= p.right + 1,
                                })),
                        };
                    });
                const rest = await look();
                if (sizes[shape]) assert.deepEqual(rest.player, sizes[shape], `${shape}: the player's size`);
                assert.ok(
                    Math.abs(rest.player[0] / rest.player[1] - (shape === 'tall' ? 270 / 480 : 480 / 270)) < 0.02,
                    `${shape}: the clip's shape, ${rest.player}`,
                );
                assert.deepEqual(rest.clip, [0, 0, ...rest.player], `${shape}: the clip fills it`);
                assert.deepEqual(rest.off, [0, 0], `${shape}: the play button is in the middle`);
                // An iPhone shows the clip full screen by itself: the player says so, and keeps its place in the chat
                const iphone = (on) =>
                    page.evaluate((on) => {
                        const { classList } = document.querySelector('#zp-chat-messages div.video-js');
                        for (const name of ['vjs-fullscreen', 'vjs-ios-native-fs']) classList.toggle(name, on);
                    }, on);
                await iphone(true);
                assert.deepEqual((await look()).player, rest.player, `${shape}: its place while an iPhone shows it full screen`);
                await iphone(false);
                await page.focus('.vjs-big-play-button');
                await page.keyboard.press('Enter');
                await page.waitForSelector('#zp-chat-messages .vjs-has-started');
                const { controls } = await look();
                assert.ok(controls.length >= 3, `${shape}: play, sound, full screen: ${JSON.stringify(controls)}`);
                for (const c of controls) assert.ok(c.svg && c.icon > 10 && c.inside, `${shape}: ${JSON.stringify(c)}`);
                assert.deepEqual(errors, []);
                if (!(await page.evaluate(() => document.fullscreenEnabled))) continue; // as on an iPhone, which has a player of its own for it
                await page.focus('.vjs-fullscreen-control');
                await page.keyboard.press('Enter');
                await page.waitForFunction(() => document.fullscreenElement);
                await settled(page);
                const screen = await page.evaluate(() => [0, 0, innerWidth, innerHeight]);
                assert.deepEqual((await look()).clip, screen, `${shape}: full screen fills the screen`);
                await page.keyboard.press('Enter');
                await page.waitForFunction(() => !document.fullscreenElement);
                await settled(page);
                assert.deepEqual((await look()).player, rest.player, `${shape}: and gives the size back`);
                assert.deepEqual(errors, []);
            }
    },

    "a clip whose player does not load is a clip with the browser's own controls": async (browser) => {
        const { page } = await open(browser, WIDE, { player: false });
        await say(page, 'Here you go ![meme](/assets/memes/tall.webm)');
        await sized(page, 1);
        await page.waitForSelector('#zp-chat-messages video:not(.video-js)');
        await settled(page);
        const clip = await page.evaluate(() => {
            const v = document.querySelector('#zp-chat-messages video'),
                box = v.getBoundingClientRect();
            return [v.controls, Math.round(box.width), Math.round(box.height)];
        });
        assert.deepEqual(clip, [true, 169, 300]);
    },

    'what arrives is in view at once, and still when it has its size': async (browser) => {
        for (const opts of [WIDE, PHONE]) {
            const { page, errors } = await open(browser, opts, { wait: 200 });
            for (let i = 0; i < 9; i++) await say(page, `Line ${i}: a chat that has gone on for a while, long enough to scroll.`);
            const media = ['one.png', 'tall.webm', 'wide.webm'];
            for (const [i, file] of media.entries()) {
                await say(page, `Here you go ![meme](/assets/memes/${file})`);
                await atEnd(page, `${file} arrives`);
                await sized(page, i + 1);
                await atEnd(page, `${file} has its size`);
            }
            await say(page, 'And another: ![meme](/assets/memes/two.png)');
            await say(page, 'A line right after it, before the picture has its size.');
            await sized(page, 4);
            await atEnd(page, 'a line right after a picture');
            assert.deepEqual(errors, []);
        }
    },

    'a message that grows keeps the list at its end, and leaves a visitor who reads further up where they are': async (browser) => {
        const { page, errors } = await open(browser, { ...WIDE, hasTouch: true });
        for (let i = 0; i < 9; i++) await say(page, `Line ${i}: a chat that has gone on for a while, with [a link](https://example.com/${i}).`);
        await chat(page).evaluate((l) => {
            l.style.overflowAnchor = 'none'; // the browser's own help is out of it
            l.lastElementChild.append(Object.assign(document.createElement('div'), { id: 'picture' }));
            l.tabIndex = 0;
            l.focus({ preventScroll: true });
        });
        // A picture in it gets 200 px more: how far is the end then? What comes first happens in the same frame, before
        // the page can hear of a scroll, each in its own turn and laid out
        const grow = async (...first) => {
            await chat(page).evaluate(async (l, first) => {
                for (const what of first) {
                    if (what === 'moved up a little') l.scrollTop -= 30;
                    else if (what === 'she stops typing') window.dispatchEvent(new CustomEvent('zephyy-ctrl', { detail: { typing: false } }));
                    else
                        window.dispatchEvent(new CustomEvent('zephyy-msg', { detail: { key: what, role: 'assistant', content: what, timestamp: Date.now() } }));
                    l.getBoundingClientRect();
                    await null;
                }
                const picture = l.querySelector('#picture');
                picture.style.height = `${picture.offsetHeight + 200}px`;
            }, first);
            await settled(page);
            return fromEnd(page);
        };
        const typing = (typing) => page.evaluate((typing) => window.dispatchEvent(new CustomEvent('zephyy-ctrl', { detail: { typing } })), typing);
        const { x, y, width, height } = await chat(page).boundingBox();
        const cdp = engine === 'chromium' && (await page.context().newCDPSession(page));
        const touch = (type, dy) =>
            cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + width / 2, y: y + height / 2 + dy }] });
        // Swipes of 8 x 20 px, down (1) to see what is further up, or up (-1)
        const finger = async (way, swipes) => {
            for (; swipes--; await touch('touchEnd')) {
                await touch('touchStart', -80 * way);
                for (let i = 1; i <= 8; i++) await touch('touchMove', (20 * i - 80) * way);
            }
        };
        for (const [what, handUp, handDown] of [
            ['the wheel', () => page.mouse.wheel(0, -150), () => page.mouse.wheel(0, 9000)],
            ...(cdp ? [['a finger', () => finger(1, 1), () => finger(-1, 4)]] : []),
            ['a key', () => page.keyboard.press('PageUp'), () => page.keyboard.press('End')],
            ['the focus, which brings a link into view', () => page.locator('#zp-chat-messages a').first().focus()],
        ]) {
            await say(page, `A line of hers before ${what}.`);
            assert.equal(await grow(), 0, `at the end, before ${what}`);
            await move(page, handUp, up);
            assert.ok((await grow()) > 200, `moved up by ${what}: left there`);
            await typing(true);
            assert.ok((await grow()) > 400, `and when she types: left there, ${what}`);
            await typing(false);
            if (!handDown) continue;
            await move(page, handDown, down);
            assert.equal(await grow(), 0, `moved back by ${what}: at the end again`);
        }
        assert.equal(await grow('A new line, which goes to the end as every message does.'), 0, 'a new message, and it grows');
        assert.equal(await grow('moved up a little', 'And one more line.'), 0, 'a new message right after a move up');
        await chat(page).evaluate((l) => (l.style.maxHeight = '300px'));
        await atEnd(page, 'the list itself gets lower');
        await typing(true);
        await atEnd(page, 'she types');
        assert.equal(await grow('she stops typing'), 0, 'her line goes, which moves the list up, and a message grows before the page hears of it');
        assert.ok((await grow('moved up a little')) > 200, 'moved up in the very frame in which it grows');
        assert.ok((await grow('Another line.', 'moved up a little')) > 200, 'moved up right after a message, still below where the end was before it');
        await move(page, () => page.mouse.wheel(0, 9000), down);
        await move(page, () => page.mouse.wheel(0, -50), up);
        assert.ok((await grow()) > 200, 'back at the end and a little up again, still below where it last went to its end');
        assert.deepEqual(errors, []);
    },

    'a visitor who reads further up still reads the same line when something above it gets its size': async (browser) => {
        const { page, errors } = await open(browser);
        for (let i = 0; i < 14; i++) await say(page, `Line ${i}: a chat that has gone on for a while, long enough to scroll.`);
        await atEnd(page, 'fourteen lines');
        await move(page, () => page.mouse.wheel(0, -200), up);
        const read = () => chat(page).evaluate((l) => Math.round([...l.children].find((m) => m.textContent.includes('Line 8')).getBoundingClientRect().top));
        const at = await read();
        await chat(page).evaluate((l) => ([...l.children].find((m) => m.textContent.includes('Line 0')).style.minHeight = '900px'));
        await frames(page);
        assert.equal(await read(), at, 'the browser holds the place');
        assert.deepEqual(errors, []);
    },

    'a chat with pictures and clips in its history opens at its newest line': async (browser) => {
        const meme = (file) => `Here you go ![meme](/assets/memes/${file})`;
        // The picture last: one far above is not fetched before it comes near (loading="lazy")
        const history = ['hi', 'hey', 'gimme a meme', meme('tall.webm'), 'another', meme('wide.webm'), 'one more', meme('one.png'), 'thanks', 'any time'];
        for (const wait of [0, 300]) {
            const { page, errors } = await open(browser, WIDE, { wait, history });
            await sized(page, 3);
            await atEnd(page, `files after ${wait} ms`);
            await chat(page).evaluate((l) => (l.lastElementChild.style.minHeight = '200px'));
            await atEnd(page, `files after ${wait} ms, and the last line grows`);
            // Read a little, closed and opened again: emptied, painted anew, and the files come at once
            await move(page, () => page.mouse.wheel(0, -200), up);
            await page.evaluate(() => {
                const first = document.querySelector('.zp-chat-msg');
                first.id = 'before';
                window.before = new WeakRef(first);
            });
            await page.keyboard.press('Escape');
            await page.waitForSelector('#zp-chat-panel:not(.open)', { state: 'attached' });
            await page.keyboard.press('Enter');
            await page.waitForSelector('#before', { state: 'detached' });
            await sized(page, 3);
            await atEnd(page, `opened again, files after ${wait} ms`);
            const kept = () => page.evaluate(() => !!window.before.deref());
            for (let n = 0; n < 20 && (await kept()); n++) await page.requestGC();
            assert.ok(!(await kept()), 'the messages of before are out of memory');
            assert.deepEqual(errors, []);
        }
    },
};

void (async () => {
    const server = await serve();
    base = `http://127.0.0.1:${server.address().port}`;
    const browser = await launch();
    let failed = 0,
        ran = 0;
    for (const [name, test] of Object.entries(TESTS)) {
        if (process.env.ONLY && !name.includes(process.env.ONLY)) continue;
        ran++;
        try {
            await test(browser);
            console.log('PASS ', name);
        } catch (e) {
            failed++;
            console.log('FAIL ', name, '\n      ', e.message.split('\n').slice(0, 12).join('\n       '));
        }
        for (const ctx of browser.contexts()) await ctx.close();
    }
    await browser.close();
    server.close();
    if (!ran) ((failed = 1), console.log(`ONLY=${process.env.ONLY} matches no case`));
    console.log(failed ? `\n${failed} failed` : '\nall chat tests passed');
    process.exitCode = failed ? 1 : 0;
})();
