#!/usr/bin/env bun
// scripts/amazon-untouched.js: the commits the hook refuses because they change public/amazon/. Offline, in a scratch git repo.
// Run: bun tests/amazon-untouched.cjs (part of bun run test).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { amazonUntouched } = require('../scripts/amazon-untouched.js');
const { scripts } = require('../package.json');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amazon-untouched-'));
const put = (f, text) => {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, f), text);
};
const run = (...a) => spawnSync('git', a, { cwd: tmp, encoding: 'utf8' });
const git = (...a) => assert.equal(run(...a).status, 0, a.join(' '));
const refused = (env = {}) => amazonUntouched(tmp, env);
// The files a refusal names; its way out is run as it stands there, and then the commit has to be free to go
const takenOut = () => {
    const [what, how] = refused();
    assert.equal(spawnSync('sh', ['-c', how.match(/`(.*)`/)[1]], { cwd: tmp }).status, 0, how);
    assert.deepEqual(refused(), [], 'the way out it names works');
    return what;
};
try {
    assert.match(refused(), /^git diff exited 1\d\d: \w/, 'outside a git repo it says that it could not look');

    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    for (const f of ['a', 'b', 'c', 'd']) put(`public/amazon/${f}.html`, `${f}\n`.repeat(9));
    put('public/index.html', 'home\n');
    git('add', 'public');
    assert.equal(refused().length, 3, 'a first commit is asked too');
    git('commit', '-qm', 'first');

    put('public/amazon/a.html', 'edited by hand\n');
    put('public/index.html', 'home 2\n');
    git('add', 'public/index.html');
    assert.deepEqual(refused(), [], "an edit in the folder that isn't staged doesn't stop another commit");
    put('public/amazonian/x.html', 'x\n');
    put('public/assets/amazon.svg', '<svg/>\n');
    git('add', 'public/amazonian', 'public/assets');
    assert.deepEqual(refused(), [], 'a name that only looks like the folder is not in it');

    git('add', 'public/amazon/a.html');
    assert.deepEqual(
        refused(),
        [
            'this commit changes 1 file(s) there: public/amazon/a.html',
            'it is hands off unless Doshus names that folder. Take them out: `git restore --staged -- public/amazon`, then undo your own edits there',
            'he named it for this change? `DOSHUSWEB_ALLOW_AMAZON=1 git commit …`',
        ],
        'a staged edit is named, with the way out and the way on',
    );
    assert.deepEqual(refused({ DOSHUSWEB_ALLOW_AMAZON: '1' }), [], 'a change Doshus named goes through');
    assert.equal(refused({ DOSHUSWEB_ALLOW_AMAZON: '0' }).length, 3, 'a variable switched off allows nothing');
    takenOut();
    assert.equal(fs.readFileSync(path.join(tmp, 'public/amazon/a.html'), 'utf8'), 'edited by hand\n', "the way out leaves the file's own edits alone");
    git('checkout', '-q', '--', 'public/amazon');

    git('rm', '-q', 'public/amazon/b.html');
    git('mv', 'public/amazon/c.html', 'public/c.html');
    put('public/amazon/new pagé.html', 'new\n');
    git('add', 'public/amazon/new pagé.html');
    assert.match(
        refused()[0],
        /changes 3 file\(s\) there: public\/amazon\/b\.html, public\/amazon\/c\.html, public\/amazon\/new pagé\.html$/,
        'a deletion, a move out and a new file count',
    );
    git('mv', 'public/amazon/d.html', 'public/amazon/e.html');
    assert.match(
        refused()[0],
        /changes 5 file\(s\) there: public\/amazon\/b\.html, public\/amazon\/c\.html, public\/amazon\/d\.html, …$/,
        'a move inside is two; a long list is cut, its number is not',
    );
    git('reset', '-q', '--hard');

    // Two branches that both changed the folder, each on his word, and meet in another page
    git('checkout', '-q', '-b', 'theirs');
    put('public/amazon/a.html', 'theirs\n');
    put('public/amazon/b.html', 'theirs\n');
    put('public/index.html', 'their home\n');
    git('commit', '-qam', 'their side');
    git('checkout', '-q', 'main');
    put('public/amazon/d.html', 'ours\n');
    put('public/index.html', 'our home\n');
    git('commit', '-qam', 'our side');
    assert.equal(run('merge', '-q', 'theirs').status, 1, 'the two branches meet in one page');
    put('public/index.html', 'both homes\n');
    git('add', 'public/index.html');
    assert.deepEqual(refused(), [], "a merge may bring along what the two sides changed: that wasn't this commit");
    put('public/amazon/b.html', 'changed while merging\n');
    git('add', 'public/amazon/b.html');
    assert.equal(takenOut(), 'this commit changes 1 file(s) there: public/amazon/b.html', 'what the merge itself changes counts');
    git('restore', '--staged', '--source=HEAD', '--', 'public/amazon/a.html');
    assert.equal(takenOut(), 'this commit changes 1 file(s) there: public/amazon/a.html', "a merge that drops the other side's change counts");
    git('restore', '--staged', '--source=MERGE_HEAD', '--', 'public/amazon/d.html');
    assert.equal(takenOut(), 'this commit changes 1 file(s) there: public/amazon/d.html', "and so does one that drops our side's");

    git('reset', '-q', '--hard');

    // One file that both sides changed: Git leaves conflict marks in it, and whatever is staged, he decides
    put('public/amazon/a.html', 'ours\n');
    git('commit', '-qam', 'our side, the same file');
    assert.equal(run('merge', '-q', 'theirs').status, 1);
    git('add', 'public');
    const marks = refused();
    assert.match(fs.readFileSync(path.join(tmp, 'public/amazon/a.html'), 'utf8'), /^<<<<<<< /);
    assert.deepEqual(
        marks.slice(0, 2),
        [
            'this commit changes 1 file(s) there: public/amazon/a.html',
            'it is hands off unless Doshus names that folder. Both sides of this merge changed the same file there: `git merge --abort`, then ask him',
        ],
        "a file both sides changed is his to settle, and the way out doesn't stage Git's conflict marks",
    );
    git('restore', '--staged', '--', 'public/amazon');
    assert.deepEqual(refused()[1], marks[1], 'keeping one side of it is no way round');
    git('reset', '-q', '--hard');

    git('checkout', '-q', '--orphan', 'stranger');
    git('commit', '-qam', 'no common past');
    assert.equal(run('merge', '-q', '--no-commit', '--allow-unrelated-histories', 'theirs').status, 1);
    assert.match(refused(), /^git merge-tree exited 128: \S.*unrelated/, "where Git can't merge the two sides it says so");

    // The script itself, copied into the scratch repo as it lies in the real one
    git('checkout', '-q', '-f', 'main');
    fs.mkdirSync(path.join(tmp, 'scripts'));
    fs.copyFileSync(path.join(__dirname, '../scripts/amazon-untouched.js'), path.join(tmp, 'scripts/amazon-untouched.js'));
    const hook = (env = {}) => {
        const r = spawnSync(process.execPath, ['scripts/amazon-untouched.js'], { cwd: tmp, encoding: 'utf8', env: { ...process.env, ...env } });
        return [r.status, r.stdout.split('\n')[0]];
    };
    assert.deepEqual(hook(), [0, 'PASS  public/amazon untouched'], 'the script lets a commit go that leaves the folder alone');
    put('public/amazon/a.html', 'edited\n');
    git('add', 'public/amazon/a.html');
    assert.deepEqual(hook(), [1, 'FAIL  public/amazon untouched'], 'and stops one that changes it');
    assert.deepEqual(hook({ DOSHUSWEB_ALLOW_AMAZON: '1' }), [0, 'PASS  public/amazon untouched'], 'unless he named it');
    fs.renameSync(path.join(tmp, '.git'), path.join(tmp, 'not-git'));
    assert.match(hook().join(' '), /^0 UNKNOWN {2}public\/amazon untouched: git diff exited 1\d\d: \w/, "where it couldn't look it says so and stops nothing");
    assert.match(scripts.precommit, /^bun scripts\/amazon-untouched\.js && bun run check$/, 'the commit hook asks it first');
    assert.doesNotMatch(scripts.check, /amazon/, 'a deploy, which runs `bun run check`, is not asked');
    console.log('PASS  public/amazon untouched: 24 cases');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
