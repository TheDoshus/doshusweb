#!/usr/bin/env bun
// bun run browsers: what the tests run in, once per machine and after each Playwright update, which brings builds of its own:
// Chromium, Safari's engine (WebKit) and Firefox. WebKit needs system libraries that a server or WSL often lacks. On Debian
// and Ubuntu the missing packages are unpacked into WebKit's own folder: no root, nothing installed on the system, and gone
// with that build
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { host, launch } = require('../tests/engine.cjs');

const PLAYWRIGHT = path.join(__dirname, '../node_modules/.bin/playwright');
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1e8, stdio: 'pipe', ...options });
const line = (text) => text.trim().split('\n')[0];

// Why it does not start or play what the site's clips are; nothing if it does
async function trouble(engine) {
    let browser;
    try {
        browser = await launch(engine);
        const page = await browser.newPage();
        const vp9 = await page.evaluate(() => document.createElement('video').canPlayType('video/webm; codecs="vp9"'));
        return vp9 ? '' : 'plays no VP9';
    } catch (e) {
        return /error while loading.*|Host system is missing[^.\n]*/.exec(e.message)?.[0] ?? line(e.message);
    } finally {
        await browser?.close();
    }
}

function unpackLibraries() {
    // Playwright's own list of what this system lacks (it ends with 1 if there is any), without the fonts: the site has its own
    const { stdout } = spawnSync(PLAYWRIGHT, ['install-deps', '--dry-run', 'webkit'], { encoding: 'utf8' });
    const missing = [...stdout.matchAll(/^ {2}(\S+)$/gm)].map((m) => m[1]).filter((name) => !/^x?fonts-/.test(name));
    missing.push('libbacktrace0'); // not in the list: WebKit brings its file, without the name it asks for (Playwright 1.65)
    const part = `${host}.part`; // it becomes `host` in the last step: a run that stops half way leaves WebKit without, not with a half
    const debs = path.join(part, 'debs');
    fs.rmSync(part, { recursive: true, force: true });
    fs.mkdirSync(debs, { recursive: true });
    run('apt-get', ['download', ...missing], { cwd: debs });
    for (const deb of fs.readdirSync(debs)) run('dpkg-deb', ['--extract', path.join(debs, deb), part]);
    fs.rmSync(debs, { recursive: true });
    fs.rmSync(host, { recursive: true, force: true }); // links into it lead nowhere from here on, and are made anew
    // WebKit's own starter script looks in sys/lib. What it brings there itself stays
    const sys = path.join(host, '../minibrowser-wpe/sys/lib');
    for (const file of fs.globSync('usr/lib/*-linux-gnu/**/*.so*', { cwd: part })) {
        const link = path.join(sys, path.basename(file));
        if (file.includes('/gstreamer-1.0/') || fs.existsSync(link)) continue;
        fs.rmSync(link, { force: true });
        fs.symlinkSync(path.relative(sys, path.join(host, file)), link);
    }
    fs.renameSync(part, host);
    console.log(`WebKit: ${missing.length} packages unpacked into ${host}`);
}

void (async () => {
    const engines = ['chromium', 'firefox', 'webkit']; // WebKit last: it turns Playwright's check of the system's packages off
    run(PLAYWRIGHT, ['install', ...engines], { stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS: '1' } });
    for (const engine of engines) {
        let why = await trouble(engine);
        if (why && engine === 'webkit' && process.platform === 'linux') {
            try {
                unpackLibraries();
                why = await trouble(engine);
            } catch (e) {
                why += `; its libraries: ${line(e.stderr || e.message)}`; // no apt here, no network
            }
        }
        console.log(why ? `FAIL  ${engine}: ${why}` : `PASS  ${engine}`);
        if (why) process.exitCode = 1;
    }
})();
