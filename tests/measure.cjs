#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { launch, engine } = require('./engine.cjs');
const { serve } = require('../scripts/serve.js');

async function run() {
    const server = await serve();
    const base = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
        browser = await launch();
        async function open(options = {}, init, origin = base) {
            const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
            if (init) await context.addInitScript(init);
            const requests = [];
            await context.route(
                (url) => url.origin !== base,
                async (route) => {
                    const url = route.request().url();
                    if (new URL(url).origin === origin) {
                        const { pathname, search } = new URL(url);
                        return route.fulfill({ response: await route.fetch({ url: base + pathname + search }) });
                    }
                    if (/googletagmanager[.]com|google-analytics[.]com|google[.]com[/]g[/]collect/.test(url)) {
                        requests.push(url);
                        return route.fulfill({ contentType: 'text/javascript', body: '' });
                    }
                    return route.abort();
                },
            );
            const page = await context.newPage();
            await page.goto(origin, { waitUntil: 'load' });
            return { page, context, requests };
        }
        const { page, context, requests } = await open({ viewport: { width: 320, height: 640 }, isMobile: engine !== 'firefox', hasTouch: true });
        const settings = page.getByRole('button', { name: 'Privacy', exact: true });
        const dock = page.getByRole('dialog', { name: 'Privacy & Analytics' });
        const allow = dock.getByRole('button', { name: 'Allow', exact: true });
        assert.equal(requests.length, 0, 'a new visitor makes no Analytics request');
        assert.ok(await dock.isVisible());
        assert.ok(await page.locator('.measure-credit .footer-copyright').isVisible());
        const bounds = await dock.boundingBox();
        const footer = await page.locator('.sticky-footer').boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y + bounds.height < footer.y, 'dock fits above footer at 320px');
        await page.locator('.board[data-board=home]').evaluate((node) => node.classList.add('is-lean'));
        // The global reduced-motion rule still gives the filter a one-frame transition.
        await page.waitForFunction((node) => getComputedStyle(node).backdropFilter === 'none', await dock.elementHandle(), { timeout: 2500 });
        await page.evaluate(() => scrollTo(0, 500));
        await dock.waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(() => localStorage.getItem('doshus-measure')), null, 'scrolling away is not a choice');
        await page.evaluate(() => scrollTo(0, 0));
        await settings.click();
        assert.equal(await dock.evaluate((node) => node.matches(':modal')), false);
        assert.match(await dock.innerText(), /localStorage.*Spotify.*CoinGecko.*Discord/);
        assert.ok((await dock.boundingBox()).y + (await dock.boundingBox()).height < footer.y);
        await dock.getByRole('button', { name: 'Close' }).click();
        await dock.waitFor({ state: 'hidden' });
        assert.ok(await settings.evaluate((node) => document.activeElement === node));
        await settings.click();
        await page.setViewportSize({ width: 510, height: 720 });
        const widePhone = await dock.boundingBox();
        assert.ok(Math.abs(510 - widePhone.width - 2 * widePhone.x) < 1 && widePhone.x < 24, 'equal phone gutters beyond the desktop cap');
        const cross = await dock.locator('svg').boundingBox();
        const circle = await dock.getByRole('button', { name: 'Close' }).boundingBox();
        for (const [axis, size] of [
            ['x', 'width'],
            ['y', 'height'],
        ]) {
            assert.ok(Math.abs(cross[axis] + cross[size] / 2 - circle[axis] - circle[size] / 2) < 1, 'cross centered on ' + axis);
        }
        await page.setViewportSize({ width: 320, height: 640 });
        await page.mouse.click(5, 5);
        await dock.waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(() => localStorage.getItem('doshus-measure')), null);
        await settings.click();
        await dock.getByRole('button', { name: 'No thanks' }).click();
        await page.reload({ waitUntil: 'load' });
        assert.equal(await dock.isVisible(), false);
        assert.equal(requests.length, 0, 'No thanks persists without a Google request');
        await settings.click();
        await Promise.all([page.waitForRequest(/googletagmanager[.]com[/]gtag[/]js/), allow.click()]);
        assert.equal(requests.length, 1, 'explicit opt-in requests one tag');
        const config = await page.evaluate(() => window.dataLayer.find((item) => item[0] === 'config')[2]);
        assert.equal(config.allow_google_signals, false);
        assert.equal(config.allow_ad_personalization_signals, false);
        await page.reload({ waitUntil: 'load' });
        assert.equal(requests.length, 2, 'saved Allow loads exactly once on the next visit');
        assert.equal(await dock.isVisible(), false);
        await page.evaluate(() => {
            document.cookie = '_ga=fixture; Path=/';
            document.cookie = 'unrelated=kept; Path=/';
        });
        await settings.click();
        await dock.getByRole('button', { name: 'Turn off' }).click();
        const id = new URL(requests[0]).searchParams.get('id');
        assert.equal(await page.evaluate((id) => window['ga-disable-' + id], id), true, 'withdrawal disables the loaded tag');
        assert.equal(await page.evaluate(() => document.cookie), 'unrelated=kept');
        await page.reload({ waitUntil: 'load' });
        assert.equal(requests.length, 2, 'revoked consent never loads the tag');
        await context.close();

        const apex = await open(
            {},
            () => {
                if (sessionStorage.getItem('cookie-fixture')) return;
                sessionStorage.setItem('cookie-fixture', '1');
                document.cookie = '_ga=legacy; Domain=doshus.net; Path=/';
                document.cookie = 'unrelated=kept; Path=/';
            },
            'https://doshus.net',
        );
        assert.match(await apex.page.evaluate(() => document.cookie), /_ga=legacy/, 'first visit does not clear a cookie before a choice');
        const other = await apex.context.newPage();
        await other.goto('https://doshus.net', { waitUntil: 'load' });
        const apexDock = apex.page.getByRole('dialog', { name: 'Privacy & Analytics' });
        const tag = /googletagmanager[.]com[/]gtag[/]js/;
        await Promise.all([apex.page.waitForRequest(tag), other.waitForRequest(tag), apexDock.getByRole('button', { name: 'Allow', exact: true }).click()]);
        await apex.page.getByRole('button', { name: 'Privacy', exact: true }).click();
        await apexDock.getByRole('button', { name: 'Turn off' }).click();
        await other.waitForFunction((id) => window['ga-disable-' + id] === true, id);
        assert.equal(await apex.page.evaluate(() => document.cookie), 'unrelated=kept', 'withdrawal clears the production-domain cookie only');
        await apex.context.close();

        const gpc = await open({}, () => {
            Object.defineProperty(navigator, 'globalPrivacyControl', { value: true });
            localStorage.setItem('doshus-measure', 'yes');
        });
        assert.equal(gpc.requests.length, 0, 'GPC overrides saved Allow before the tag can load');
        const gpcDock = gpc.page.getByRole('dialog', { name: 'Privacy & Analytics' });
        assert.equal(await gpcDock.isVisible(), false, 'GPC does not prompt');
        await gpc.page.getByRole('button', { name: 'Privacy', exact: true }).click();
        assert.match(await gpcDock.innerText(), /Global Privacy Control/);
        assert.equal(await gpcDock.getByRole('button', { name: 'Allow', exact: true }).isVisible(), false);
        await gpc.page.keyboard.press('Escape');
        assert.equal(await gpcDock.isVisible(), false);
        await gpc.context.close();

        const routes = ['/', '/financehub', '/nexus', '/thelounge', '/zephyy', '/zephyy/changelog', '/zephyy/crew', '/zephyy/qa', '/zephyy/status'];
        // Amazon keeps its own legacy tags. Check isolation without executing those pages.
        const amazon = fs.globSync('public/amazon/**/*.html');
        assert.ok(amazon.length);
        for (const file of amazon) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /measure\.js|measure-settings|measure-dock/, file);
        for (const mode of ['unset', 'no', 'gpc', 'yes']) {
            const visitor = await browser.newContext({ reducedMotion: 'reduce' });
            await visitor.addInitScript((mode) => {
                if (mode === 'gpc') Object.defineProperty(navigator, 'globalPrivacyControl', { value: true });
                if (mode !== 'unset') localStorage.setItem('doshus-measure', mode === 'no' ? 'no' : 'yes');
            }, mode);
            const hits = [];
            await visitor.route('**/*', (route) => {
                const url = new URL(route.request().url());
                if (url.origin === base) return route.continue();
                if (/(^|[.])(googletagmanager|google-analytics)[.]com$/.test(url.hostname)) hits.push(url.href);
                return route.abort();
            });
            const tab = await visitor.newPage();
            for (const path of routes) {
                const before = hits.length;
                const response = await tab.goto(base + path);
                assert.equal(response.status(), 200, path);
                assert.equal(await tab.locator('.measure-settings').count(), 1, path);
                assert.equal(hits.length - before, mode === 'yes' ? 1 : 0, mode + ' ' + path);
                if (mode === 'yes') assert.equal(new URL(hits.at(-1)).searchParams.get('id'), 'G-KQ1RGHNMZG');
            }
            if (mode === 'yes') {
                hits.length = 0;
                for (const path of ['/amazon/missing', '/bot', '/404']) {
                    const excluded = await visitor.newPage();
                    const response = await excluded.goto(base + path, { waitUntil: 'domcontentloaded' });
                    assert.equal(response.status(), path === '/amazon/missing' || path === '/404' ? 404 : 200, path);
                    assert.equal(await excluded.locator('.measure-settings, .measure-dock, script[src*="measure.js"]').count(), 0, path);
                    assert.equal(hits.length, 0, path);
                    await excluded.close();
                }
            }
            await visitor.close();
        }
        console.log(
            `PASS [${engine}] ${routes.length} public routes × 4 consent states; no shared consent module in ${amazon.length} Amazon files; missing, bot and 404 excluded`,
        );
        console.log('PASS [' + engine + '] Home Analytics: opt-in, withdrawal, cross-tab, apex cookie, GPC, lean 320px dock');
    } finally {
        await browser?.close();
        server.close();
    }
}

run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
