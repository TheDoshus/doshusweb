// The browser a suite runs in: Chromium, ENGINE=webkit (Safari's engine) or ENGINE=firefox. `bun run browsers` installs them
const fs = require('node:fs');
const path = require('node:path');
const playwright = require('playwright');

const engine = process.env.ENGINE || 'chromium';
// Chromium's full build, not the headless shell Playwright launches by default. PW_CHROMIUM=<path> is another build of it
const CHROMIUM = { channel: 'chromium', executablePath: process.env.PW_CHROMIUM || undefined, args: ['--disable-3d-apis'] };
// The libraries scripts/browsers.js unpacks for a WebKit whose system lacks some
const host = path.join(path.dirname(playwright.webkit.executablePath()), 'host');

async function launch(name = engine) {
    const options = name === 'chromium' ? CHROMIUM : {};
    if (name === 'webkit' && fs.existsSync(host)) {
        process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1'; // from here on: it looks at the system's own libraries only
        const [lib] = fs.globSync(path.join(host, 'usr/lib/*-linux-gnu'));
        options.env = {
            ...process.env,
            GIO_EXTRA_MODULES: path.join(lib, 'gio/modules'), // https
            GST_PLUGIN_PATH: path.join(lib, 'gstreamer-1.0'), // clips
            GST_REGISTRY: path.join(host, 'gst-registry.bin'),
        };
    }
    try {
        return await playwright[name].launch(options);
    } catch (e) {
        throw e.message.includes("Executable doesn't exist") ? new Error(`${name} is not installed: bun run browsers`) : e;
    }
}

module.exports = { CHROMIUM, engine, host, launch };
