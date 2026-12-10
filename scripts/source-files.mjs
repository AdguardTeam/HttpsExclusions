import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

const EXCLUSIONS_DIR = 'exclusions';
const EXCLUSIONS_FILE = /^exclusions\/[^/]+\.txt$/;
const GIT_OPTIONS = {
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
};

/**
 * Selector that reads a file from the working tree.
 */
const WORKTREE_SELECTOR = { kind: 'worktree' };

/**
 * Filters and sorts repository-relative exclusion file paths.
 *
 * @param {string[]} files Repository-relative paths.
 * @returns {string[]} Sorted exclusion file paths.
 */
function filterExclusionsFiles(files) {
    return files
        .map((file) => file.trim())
        .filter((file) => EXCLUSIONS_FILE.test(file))
        .sort();
}

/**
 * Reads one source file using the requested selector.
 *
 * @param {string} cwd Working directory.
 * @param {string} relativePath Repository-relative file path.
 * @param {{kind: string, sha?: string}} selector Source selector.
 * @returns {string} File text.
 */
export function readSource(cwd, relativePath, selector = WORKTREE_SELECTOR) {
    if (selector.kind === 'worktree') {
        try {
            return fs.readFileSync(path.join(cwd, relativePath), 'utf8');
        } catch (error) {
            if (error.code === 'ENOENT') {
                throw new Error(`Cannot read ${relativePath}: file not found.`);
            }

            throw new Error(`Cannot read ${relativePath}: ${error.message}`);
        }
    }

    let revision;
    let source;

    if (selector.kind === 'index') {
        revision = `:${relativePath}`;
        source = 'the index';
    } else if (selector.kind === 'rev') {
        revision = `${selector.sha}:${relativePath}`;
        source = selector.sha;
    } else {
        throw new Error(`Unknown source selector: ${selector.kind}`);
    }

    try {
        return execFileSync('git', ['show', revision], {
            ...GIT_OPTIONS,
            cwd,
        });
    } catch (error) {
        const detail = `${error.stderr || error.message}`.trim();

        throw new Error(`Cannot read ${relativePath} from ${source}: ${detail}`);
    }
}

/**
 * Lists the exclusion files that belong to the requested source.
 *
 * The worktree uses the file system. The index and a revision use git, so the
 * file list always matches the selected source.
 *
 * @param {string} cwd Working directory.
 * @param {{kind: string, sha?: string}} selector Source selector.
 * @returns {string[]} Sorted repository-relative file paths.
 */
export function listSourceFiles(cwd, selector = WORKTREE_SELECTOR) {
    if (selector.kind === 'worktree') {
        let entries;

        try {
            entries = fs.readdirSync(path.join(cwd, EXCLUSIONS_DIR), { withFileTypes: true });
        } catch (error) {
            throw new Error(`Cannot read directory ${EXCLUSIONS_DIR}: ${error.message}`);
        }

        return entries
            .filter((entry) => entry.isFile() && entry.name.endsWith('.txt'))
            .map((entry) => `${EXCLUSIONS_DIR}/${entry.name}`)
            .sort();
    }

    if (selector.kind === 'index') {
        try {
            const output = execFileSync(
                'git',
                ['ls-files', '--cached', '--', 'exclusions/*.txt'],
                { ...GIT_OPTIONS, cwd },
            );

            return filterExclusionsFiles(output.split('\n'));
        } catch (error) {
            const detail = `${error.stderr || error.message}`.trim();

            throw new Error(`Cannot list exclusions files from the index: ${detail}`);
        }
    }

    if (selector.kind === 'rev') {
        try {
            const output = execFileSync(
                'git',
                ['ls-tree', '-r', '--name-only', selector.sha, '--', EXCLUSIONS_DIR],
                { ...GIT_OPTIONS, cwd },
            );

            return filterExclusionsFiles(output.split('\n'));
        } catch (error) {
            const detail = `${error.stderr || error.message}`.trim();

            throw new Error(`Cannot list exclusions files from ${selector.sha}: ${detail}`);
        }
    }

    throw new Error(`Unknown source selector: ${selector.kind}`);
}

/**
 * Parses the shared `--staged` and `--rev <sha>` selector flags.
 *
 * Flags that are not selectors are returned in `remaining`, so callers can
 * parse their own flags.
 *
 * @param {string[]} args Command line arguments.
 * @returns {{selector: object, remaining: string[], error?: string}} Parsed arguments.
 */
export function parseSelector(args) {
    let selector = WORKTREE_SELECTOR;
    const remaining = [];

    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index];

        if (arg === '--staged') {
            if (selector.kind !== 'worktree') {
                return { error: 'Only one of --staged and --rev can be used.' };
            }

            selector = { kind: 'index' };
        } else if (arg === '--rev') {
            const sha = args[index + 1];

            if (selector.kind !== 'worktree') {
                return { error: 'Only one of --staged and --rev can be used.' };
            }

            if (typeof sha !== 'string' || sha === '' || sha.startsWith('--')) {
                return { error: '--rev requires a commit SHA.' };
            }

            selector = { kind: 'rev', sha };
            index += 1;
        } else {
            remaining.push(arg);
        }
    }

    return { remaining, selector };
}
