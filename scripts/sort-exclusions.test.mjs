import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(new URL('./sort-exclusions.mjs', import.meta.url));

const SORTED_TEXT = '//\n// Test exclusions\n//\n\nalpha.com\nbeta.com\n';
const UNSORTED_TEXT = '//\n// Test exclusions\n//\n\nzeta.com\nalpha.com\n';

/**
 * Runs the CLI in a temporary directory.
 *
 * @param {string} directory Temporary directory.
 * @param {string|string[]} args CLI arguments.
 * @param {object} env Extra environment variables.
 * @returns {object} Spawn result.
 */
function runCli(directory, args, env = {}) {
    const cliArgs = Array.isArray(args) ? args : [args];

    return spawnSync(process.execPath, [SCRIPT_PATH, ...cliArgs], {
        cwd: directory,
        encoding: 'utf8',
        env: {
            ...process.env,
            GITHUB_ACTIONS: 'false',
            ...env,
        },
    });
}

/**
 * Runs git in a temporary directory.
 *
 * @param {string} directory Temporary directory.
 * @param {string[]} args Git arguments.
 * @returns {object} Spawn result.
 */
function runGit(directory, args) {
    return spawnSync('git', args, {
        cwd: directory,
        encoding: 'utf8',
    });
}

/**
 * Writes one exclusion file.
 *
 * @param {string} directory Temporary directory.
 * @param {string} name File name inside `exclusions`.
 * @param {string} text File text.
 * @returns {void}
 */
function writeExclusion(directory, name, text) {
    fs.writeFileSync(path.join(directory, 'exclusions', name), text, 'utf8');
}

/**
 * Reads one exclusion file.
 *
 * @param {string} directory Temporary directory.
 * @param {string} name File name inside `exclusions`.
 * @returns {string} File text.
 */
function readExclusion(directory, name) {
    return fs.readFileSync(path.join(directory, 'exclusions', name), 'utf8');
}

/**
 * Initializes a git repository with one committed exclusion file.
 *
 * @param {string} directory Temporary directory.
 * @param {string} text Committed file text.
 * @returns {void}
 */
function initRepository(directory, text = SORTED_TEXT) {
    const commands = [
        ['init', '-q'],
        ['config', 'user.email', 'test@example.com'],
        ['config', 'user.name', 'Test User'],
        ['config', 'core.autocrlf', 'false'],
        ['config', 'core.hooksPath', '.git/hooks'],
        ['config', 'commit.gpgsign', 'false'],
    ];

    commands.forEach((args) => {
        const result = runGit(directory, args);

        assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    });

    writeExclusion(directory, 'test.txt', text);

    const add = runGit(directory, ['add', '-A']);
    assert.equal(add.status, 0, add.stderr);

    const commit = runGit(directory, ['commit', '-q', '-m', 'initial']);
    assert.equal(commit.status, 0, commit.stderr);
}

/**
 * Creates a temporary directory with an exclusions directory and removes it after the callback.
 *
 * @param {Function} callback Test callback.
 * @returns {void}
 */
function withTempDirectory(callback) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sort-exclusions-'));
    fs.mkdirSync(path.join(directory, 'exclusions'));

    try {
        callback(directory);
    } finally {
        fs.rmSync(directory, {
            recursive: true,
            force: true,
        });
    }
}

/**
 * Joins stdout and stderr.
 *
 * @param {object} result Spawn result.
 * @returns {string} Combined output.
 */
function output(result) {
    return `${result.stdout}${result.stderr}`;
}

test('accepts an already sorted file', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', SORTED_TEXT);

    const result = runCli(directory, '--check');

    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
}));

test('reports out-of-order rules in a group', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// group\nzeta.com\nalpha.com\n');

    const result = runCli(directory, '--check');

    assert.equal(result.status, 1);
    assert.match(output(result), /Sorting errors found: exclusions\/test\.txt/);
    assert.match(output(result), /zeta\.com/);
    assert.match(output(result), /Run `yarn sort:apply`/);
}));

test('reports out-of-order groups', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// group b\nbbbb.com\n// group a\naaaa.com\n');

    const result = runCli(directory, '--check');

    assert.equal(result.status, 1);
    assert.match(output(result), /Sorting errors found: exclusions\/test\.txt/);
}));

test('sorts ungrouped rules before groups', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// group\na.com\n\nzzz.com\n');

    const checkResult = runCli(directory, '--check');

    assert.equal(checkResult.status, 1);

    const applyResult = runCli(directory, '--apply');

    assert.equal(applyResult.status, 0);
    assert.equal(readExclusion(directory, 'test.txt'), '//\n// Test\n//\n\nzzz.com\n// group\na.com\n');
}));

test('preserves a multi-line header', () => withTempDirectory((directory) => {
    const text = '//\n// Title line 1\n// Title line 2\n//\n\nalpha.com\n';
    writeExclusion(directory, 'test.txt', text);

    const result = runCli(directory, '--check');

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
}));

test('keeps a boundary in place and sorts regions independently', () => withTempDirectory((directory) => {
    const text = '//\n// Test\n//\n\nzeta.com\nalpha.com\n\n//\n// Middle\n//\n\ndelta.com\nbeta.com\n';
    writeExclusion(directory, 'test.txt', text);

    const result = runCli(directory, '--apply');

    assert.equal(result.status, 0);
    assert.equal(
        readExclusion(directory, 'test.txt'),
        '//\n// Test\n//\n\nalpha.com\nzeta.com\n\n//\n// Middle\n//\n\nbeta.com\ndelta.com\n',
    );
}));

test('keeps a multi-line group comment in original order', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// second line\n// first line\nbeta.com\nalpha.com\n');

    const result = runCli(directory, '--apply');

    assert.equal(result.status, 0);
    assert.equal(
        readExclusion(directory, 'test.txt'),
        '//\n// Test\n//\n\n// second line\n// first line\nalpha.com\nbeta.com\n',
    );
}));

test('sorts quoted rules by raw text', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\nalpha.com\n"alpha.com"\n');

    const result = runCli(directory, '--apply');

    assert.equal(result.status, 0);
    assert.equal(readExclusion(directory, 'test.txt'), '//\n// Test\n//\n\n"alpha.com"\nalpha.com\n');
}));

test('reports exact duplicates and does not remove them on apply', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\nalpha.com\nalpha.com\n');

    const checkResult = runCli(directory, '--check');

    assert.equal(checkResult.status, 1);
    assert.match(output(checkResult), /Duplicate rules: exclusions\/test\.txt/);
    assert.match(output(checkResult), /alpha\.com/);
    assert.match(output(checkResult), /Review manually\./);

    const applyResult = runCli(directory, '--apply');

    assert.equal(applyResult.status, 0);

    const text = readExclusion(directory, 'test.txt');
    const count = text.split('\n').filter((line) => line === 'alpha.com').length;

    assert.equal(count, 2);

    const secondCheck = runCli(directory, '--check');

    assert.equal(secondCheck.status, 1);
    assert.match(output(secondCheck), /Duplicate rules/);
}));

test('normalizes CRLF, a missing final newline, and extra blank lines', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\r\n// Test\r\n//\r\n\r\nalpha.com\r\n\r\n\r\nbeta.com');

    const checkResult = runCli(directory, '--check');

    assert.equal(checkResult.status, 1);
    assert.match(output(checkResult), /Formatting differs: exclusions\/test\.txt/);

    const applyResult = runCli(directory, '--apply');

    assert.equal(applyResult.status, 0);

    const text = readExclusion(directory, 'test.txt');

    assert.doesNotMatch(text, /\r/);
    assert.equal(text, '//\n// Test\n//\n\nalpha.com\nbeta.com\n');
}));

test('rejects --apply with a selector', () => withTempDirectory((directory) => {
    const stagedResult = runCli(directory, ['--apply', '--staged']);

    assert.equal(stagedResult.status, 2);
    assert.match(output(stagedResult), /--apply works only with the working tree/);

    const revResult = runCli(directory, ['--apply', '--rev', 'HEAD']);

    assert.equal(revResult.status, 2);
    assert.match(output(revResult), /--apply works only with the working tree/);
}));

test('reads a sorted index with --staged', () => withTempDirectory((directory) => {
    initRepository(directory);

    writeExclusion(directory, 'test.txt', UNSORTED_TEXT);

    const worktreeResult = runCli(directory, ['--check']);

    assert.equal(worktreeResult.status, 1);

    const stagedResult = runCli(directory, ['--check', '--staged']);

    assert.equal(stagedResult.status, 0);
    assert.equal(stagedResult.stdout, '');
    assert.equal(stagedResult.stderr, '');
}));

test('reports an unsorted index with --staged', () => withTempDirectory((directory) => {
    initRepository(directory);

    writeExclusion(directory, 'test.txt', UNSORTED_TEXT);

    const add = runGit(directory, ['add', 'exclusions/test.txt']);
    assert.equal(add.status, 0, add.stderr);

    writeExclusion(directory, 'test.txt', SORTED_TEXT);

    const worktreeResult = runCli(directory, ['--check']);

    assert.equal(worktreeResult.status, 0);

    const stagedResult = runCli(directory, ['--check', '--staged']);

    assert.equal(stagedResult.status, 1);
    assert.match(output(stagedResult), /Sorting errors found: exclusions\/test\.txt/);
}));

test('checks a revision and ignores the working tree', () => withTempDirectory((directory) => {
    initRepository(directory);

    writeExclusion(directory, 'test.txt', UNSORTED_TEXT);

    const worktreeResult = runCli(directory, ['--check']);

    assert.equal(worktreeResult.status, 1);

    const revResult = runCli(directory, ['--check', '--rev', 'HEAD']);

    assert.equal(revResult.status, 0);
    assert.equal(revResult.stdout, '');
    assert.equal(revResult.stderr, '');
}));

test('reports an invalid revision', () => withTempDirectory((directory) => {
    initRepository(directory);

    const result = runCli(directory, ['--check', '--rev', 'does-not-exist']);

    assert.equal(result.status, 2);
    assert.match(output(result), /Cannot list exclusions files from does-not-exist:/);
}));

test('accepts a file without a header', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', 'alpha.com\nbeta.com\n');

    const result = runCli(directory, '--check');

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
}));

test('prints GitHub annotations', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', UNSORTED_TEXT);

    const result = runCli(directory, '--check', {
        GITHUB_ACTIONS: 'true',
    });

    assert.equal(result.status, 1);
    assert.match(result.stdout, /::error file=exclusions\/test\.txt,line=\d+::/);
    assert.match(result.stdout, /is out of order/);
}));

test('rejects --rev without a value', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', SORTED_TEXT);

    const result = runCli(directory, ['--check', '--rev']);

    assert.equal(result.status, 2);
    assert.match(output(result), /--rev requires a commit SHA/);
}));

test('rejects --staged together with --rev', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', SORTED_TEXT);

    const result = runCli(directory, ['--check', '--staged', '--rev', 'HEAD']);

    assert.equal(result.status, 2);
    assert.match(output(result), /Only one of --staged and --rev can be used/);
}));

test('reports a missing exclusions directory', () => withTempDirectory((directory) => {
    fs.rmSync(path.join(directory, 'exclusions'), { recursive: true, force: true });

    const result = runCli(directory, '--check');

    assert.equal(result.status, 2);
    assert.match(output(result), /Cannot read directory exclusions/);
}));

test('checks a file deleted from the worktree with --staged', () => withTempDirectory((directory) => {
    initRepository(directory);

    writeExclusion(directory, 'extra.txt', UNSORTED_TEXT);

    const add = runGit(directory, ['add', 'exclusions/extra.txt']);
    assert.equal(add.status, 0, add.stderr);

    fs.rmSync(path.join(directory, 'exclusions', 'extra.txt'));

    const result = runCli(directory, ['--check', '--staged']);

    assert.equal(result.status, 1);
    assert.match(output(result), /Sorting errors found: exclusions\/extra\.txt/);
}));

test('checks a committed file deleted from the worktree with --rev', () => withTempDirectory((directory) => {
    initRepository(directory);

    writeExclusion(directory, 'extra.txt', UNSORTED_TEXT);

    const add = runGit(directory, ['add', 'exclusions/extra.txt']);
    assert.equal(add.status, 0, add.stderr);

    const commit = runGit(directory, ['commit', '-q', '-m', 'add extra']);
    assert.equal(commit.status, 0, commit.stderr);

    fs.rmSync(path.join(directory, 'exclusions', 'extra.txt'));

    const revResult = runCli(directory, ['--check', '--rev', 'HEAD']);

    assert.equal(revResult.status, 1);
    assert.match(output(revResult), /Sorting errors found: exclusions\/extra\.txt/);

    const stagedResult = runCli(directory, ['--check', '--staged']);

    assert.equal(stagedResult.status, 1);
    assert.match(output(stagedResult), /Sorting errors found: exclusions\/extra\.txt/);
}));

test('ignores an untracked worktree file with --staged', () => withTempDirectory((directory) => {
    initRepository(directory);

    writeExclusion(directory, 'extra.txt', UNSORTED_TEXT);

    const result = runCli(directory, ['--check', '--staged']);

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
}));

test('reports and removes a BOM', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', `\uFEFF${SORTED_TEXT}`);

    const checkResult = runCli(directory, '--check');

    assert.equal(checkResult.status, 1);
    assert.match(output(checkResult), /Formatting differs: exclusions\/test\.txt/);

    const applyResult = runCli(directory, '--apply');

    assert.equal(applyResult.status, 0);
    assert.equal(readExclusion(directory, 'test.txt'), SORTED_TEXT);
}));

test('reports an unwrapped boundary', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// bare\n// not wrapped\n\nalpha.com\n');

    const result = runCli(directory, '--check');

    assert.equal(result.status, 1);
    assert.match(output(result), /Comment block must be wrapped with \/\//);
}));

test('keeps a header immediately followed by a group', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n// group\nbeta.com\nalpha.com\n');

    const result = runCli(directory, '--apply');

    assert.equal(result.status, 0);
    assert.equal(
        readExclusion(directory, 'test.txt'),
        '//\n// Test\n//\n\n// group\nalpha.com\nbeta.com\n',
    );
}));

test('is idempotent and check does not modify files', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', UNSORTED_TEXT);

    const before = readExclusion(directory, 'test.txt');
    const checkResult = runCli(directory, '--check');

    assert.equal(checkResult.status, 1);
    assert.equal(readExclusion(directory, 'test.txt'), before);

    const firstApply = runCli(directory, '--apply');

    assert.equal(firstApply.status, 0);

    const afterFirstApply = readExclusion(directory, 'test.txt');

    const secondApply = runCli(directory, '--apply');

    assert.equal(secondApply.status, 0);
    assert.equal(readExclusion(directory, 'test.txt'), afterFirstApply);

    const secondCheck = runCli(directory, '--check');

    assert.equal(secondCheck.status, 0);
}));

test('reports a duplicate rule split across groups', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// group a\ndup.com\n// group b\ndup.com\n');

    const result = runCli(directory, '--check');

    assert.equal(result.status, 1);
    assert.match(output(result), /Duplicate rules: exclusions\/test\.txt/);
    assert.match(output(result), /dup\.com/);
}));

test('prints duplicate and boundary annotations', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'dup.txt', '//\n// Test\n//\n\n// group a\ndup.com\n// group b\ndup.com\n');
    writeExclusion(directory, 'boundary.txt', '//\n// Test\n//\n\n// bare\n// not wrapped\n\nalpha.com\n');

    const result = runCli(directory, '--check', {
        GITHUB_ACTIONS: 'true',
    });

    assert.equal(result.status, 1);
    assert.match(result.stdout, /::error file=exclusions\/dup\.txt,line=\d+::Duplicate rule "dup\.com"/);
    assert.match(
        result.stdout,
        /::error file=exclusions\/boundary\.txt,line=\d+::Comment block must be wrapped with \/\//,
    );
}));

test('accepts a wrapped boundary at EOF', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\nalpha.com\n\n//\n// End\n//\n');

    const result = runCli(directory, '--check');

    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
}));

test('does not treat a leading group comment as a header', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Group title\nzeta.com\n// other\nalpha.com\n');

    const checkResult = runCli(directory, '--check');

    assert.equal(checkResult.status, 0);
    assert.equal(checkResult.stderr, '');

    const applyResult = runCli(directory, '--apply');

    assert.equal(applyResult.status, 0);
    assert.equal(
        readExclusion(directory, 'test.txt'),
        '//\n// Group title\nzeta.com\n// other\nalpha.com\n',
    );
}));

test('sorts groups by their first comment line', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\n// Zebra app\nalpha.com\n// Alpha app\nbeta.com\n');

    const result = runCli(directory, '--apply');

    assert.equal(result.status, 0);
    assert.equal(
        readExclusion(directory, 'test.txt'),
        '//\n// Test\n//\n\n// Alpha app\nbeta.com\n// Zebra app\nalpha.com\n',
    );
}));

test('breaks a case-insensitive tie by raw text', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\n// Test\n//\n\nalpha.com\nB.com\nAlpha.com\na.com\n');

    const result = runCli(directory, '--apply');

    assert.equal(result.status, 0);
    assert.equal(
        readExclusion(directory, 'test.txt'),
        '//\n// Test\n//\n\na.com\nAlpha.com\nalpha.com\nB.com\n',
    );
}));

test('prints a formatting annotation', () => withTempDirectory((directory) => {
    writeExclusion(directory, 'test.txt', '//\r\n// Test\r\n//\r\n\r\nalpha.com\r\nbeta.com');

    const result = runCli(directory, '--check', {
        GITHUB_ACTIONS: 'true',
    });

    assert.equal(result.status, 1);
    assert.match(result.stdout, /::error file=exclusions\/test\.txt::Formatting differs/);
}));
