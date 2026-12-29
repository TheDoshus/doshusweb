#!/usr/bin/env bun
// The first question of `bun run precommit`, which the commit hook runs: does this commit leave public/amazon/ alone? Doshus syncs
// that folder by hand to another host, so it is hands off unless he names it (2026-10-10, AGENTS.md § Layout). On 2026-12-29 a
// commit rewrote 41 pages of it, and nothing said so. Not part of `bun run check`: a deploy runs that too, and isn't asked this.
const path = require('path');
const { spawnSync } = require('child_process');

// What stands against the commit, or why it couldn't look, as a string
function amazonUntouched(root, env = process.env) {
    if (env.DOSHUSWEB_ALLOW_AMAZON === '1') return [];
    const git = (...args) => {
        const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
        const why = `git ${args[0]} exited ${r.status ?? r.error?.code ?? r.signal}: ${(r.stderr || '').trim().split('\n')[0]}`;
        return { status: r.status, names: (r.stdout || '').split('\0').filter(Boolean), why };
    };
    // The folder has to stay as the last commit has it; in a merge, as Git's own merge of the two sides leaves it (its tree), so
    // that what either side changed there comes along. A file that both sides changed is for him to settle
    let tree;
    let clash = [];
    if (git('rev-parse', '-q', '--verify', 'MERGE_HEAD').status === 0) {
        const merge = git('merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', 'MERGE_HEAD');
        if (merge.status !== 0 && merge.status !== 1) return merge.why;
        [tree, ...clash] = merge.names;
        clash = clash.filter((f) => /^public\/amazon(\/|$)/.test(f));
    }
    const staged = git('diff', '--cached', '--no-renames', '--name-only', '-z', ...(tree ? [tree] : []), '--', 'public/amazon');
    if (staged.status !== 0) return staged.why;
    const files = [...new Set([...clash, ...staged.names])];
    if (!files.length) return [];
    const out = clash.length
        ? 'Both sides of this merge changed the same file there: `git merge --abort`, then ask him'
        : `Take them out: \`git restore --staged ${tree ? `--source=${tree} ` : ''}-- public/amazon\`, then undo your own edits there`;
    return [
        `this commit changes ${files.length} file(s) there: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''}`,
        `it is hands off unless Doshus names that folder. ${out}`,
        'he named it for this change? `DOSHUSWEB_ALLOW_AMAZON=1 git commit …`',
    ];
}

if (require.main === module) {
    const found = amazonUntouched(path.join(__dirname, '..'));
    const blind = typeof found === 'string';
    console.log(`${blind ? 'UNKNOWN' : found.length ? 'FAIL' : 'PASS'}  public/amazon untouched${blind ? `: ${found}` : ''}`);
    if (!blind) for (const line of found) console.log(`      ${line}`);
    process.exitCode = !blind && found.length ? 1 : 0; // couldn't look: said, and no reason to stop a commit
}

module.exports = { amazonUntouched };
