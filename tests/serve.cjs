#!/usr/bin/env bun
// scripts/serve.js answers one range of a file as Firebase does: Safari plays no MP4 without it, so a clip that works live
// looked broken here. Any other range is left out, and the whole file comes. Run: bun tests/serve.cjs (part of bun run test).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../scripts/serve.js');

const whole = fs.readFileSync(path.join(__dirname, '..', 'public', 'robots.txt'));
const n = whole.length;
void (async () => {
    const server = await serve(0);
    const at = `http://localhost:${server.address().port}`;
    const ask = async (range, page = '/robots.txt') => {
        const r = await fetch(at + page, { headers: range ? { range } : {} });
        return [r.status, r.headers.get('content-range'), Buffer.from(await r.arrayBuffer())];
    };
    for (const [range, first, last] of [
        ['bytes=0-0', 0, 0],
        ['bytes=0-1', 0, 1],
        ['bytes=3-', 3, n - 1],
        [`bytes=3-${n + 9}`, 3, n - 1],
        [`bytes=${n - 1}-`, n - 1, n - 1],
    ])
        assert.deepEqual(await ask(range), [206, `bytes ${first}-${last}/${n}`, whole.subarray(first, last + 1)], range);
    for (const range of [undefined, `bytes=${n}-`, 'bytes=5-2', 'bytes=-5', 'bytes=0-1,4-5', 'items=0-1'])
        assert.deepEqual(await ask(range), [200, null, whole], `${range}: the whole file`);
    assert.deepEqual((await ask('bytes=0-1', '/no-such-page')).slice(0, 2), [404, null], 'a miss stays one');
    server.close();
    console.log('PASS  serve');
})();
