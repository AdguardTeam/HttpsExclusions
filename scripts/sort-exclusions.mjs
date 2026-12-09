import fs from 'node:fs';
import path from 'node:path';
import { listSourceFiles, readSource, parseSelector } from './source-files.mjs';

const MAX_REPORTED_IDS = 100;
const MAX_ANNOTATIONS = 10;
const USAGE = 'Usage: node scripts/sort-exclusions.mjs <--check|--apply> [--staged | --rev <sha>]';

/**
 * Checks whether a line is a comment.
 *
 * @param {string} line Source line.
 * @returns {boolean} True for comment lines.
 */
function isComment(line) {
    return line.trim().startsWith('//');
}

/**
 * Checks whether a line is a bare comment marker (`//`).
 *
 * @param {string} line Source line.
 * @returns {boolean} True for a bare comment marker.
 */
function isBareComment(line) {
    return line.trim() === '//';
}

/**
 * Parses the optional file title at the very start of the file.
 *
 * A header is a wrapped comment block.
 *
 * @param {string[]} lines Normalized lines.
 * @returns {{header: {lines: string[], lineNo: number}|null, start: number}} Parsed header.
 */
function parseHeader(lines) {
    let first = 0;

    while (first < lines.length && lines[first].trim() === '') {
        first += 1;
    }

    if (first >= lines.length) {
        return { header: null, start: 0 };
    }

    if (isBareComment(lines[first])) {
        let close = -1;
        let nonEmpty = 0;

        for (let index = first + 1; index < lines.length && isComment(lines[index]); index += 1) {
            if (isBareComment(lines[index])) {
                if (nonEmpty > 0) {
                    close = index;
                    break;
                }
            } else {
                nonEmpty += 1;
            }
        }

        if (close !== -1) {
            return {
                header: {
                    lines: lines.slice(first, close + 1),
                    lineNo: first + 1,
                },
                start: close + 1,
            };
        }
    }

    return { header: null, start: 0 };
}

/**
 * Parses an exclusion file into boundaries and regions.
 *
 * A comment block followed directly by rules is a group. A comment block
 * followed by a blank line is a boundary and splits the file into regions.
 *
 * @param {string} text File text.
 * @returns {{header: object|null, items: object[]}} Parsed file.
 */
function parseFile(text) {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
    const { header, start } = parseHeader(lines);
    const items = [];
    let region = null;

    const ensureRegion = () => {
        if (region === null) {
            region = {
                type: 'region',
                lineNo: start + 1,
                entries: [],
            };
        }

        return region;
    };

    let index = start;

    while (index < lines.length) {
        const line = lines[index];

        if (line.trim() === '') {
            index += 1;
        } else if (isComment(line)) {
            const commentStart = index;
            const comments = [];

            while (index < lines.length && isComment(lines[index])) {
                comments.push({
                    text: lines[index],
                    lineNo: index + 1,
                });
                index += 1;
            }

            if (index < lines.length && lines[index].trim() !== '' && !isComment(lines[index])) {
                const rules = [];

                while (index < lines.length && lines[index].trim() !== '' && !isComment(lines[index])) {
                    rules.push({
                        text: lines[index].trim(),
                        lineNo: index + 1,
                    });
                    index += 1;
                }

                ensureRegion().entries.push({
                    type: 'group',
                    lineNo: commentStart + 1,
                    comments,
                    rules,
                });
            } else {
                if (region !== null) {
                    items.push(region);
                    region = null;
                }

                items.push({
                    type: 'boundary',
                    lineNo: commentStart + 1,
                    comments,
                });
            }
        } else {
            const ruleStart = index;
            const rules = [];

            while (index < lines.length && lines[index].trim() !== '' && !isComment(lines[index])) {
                rules.push({
                    text: lines[index].trim(),
                    lineNo: index + 1,
                });
                index += 1;
            }

            ensureRegion().entries.push({
                type: 'ungrouped',
                lineNo: ruleStart + 1,
                rules,
            });
        }
    }

    if (region !== null) {
        items.push(region);
    }

    return { header, items };
}

/**
 * Compares two strings case-insensitively, then in raw order.
 *
 * @param {string} a First string.
 * @param {string} b Second string.
 * @returns {number} Negative, zero, or positive number.
 */
function compareText(a, b) {
    const lowerA = a.toLowerCase();
    const lowerB = b.toLowerCase();

    if (lowerA < lowerB) {
        return -1;
    }

    if (lowerA > lowerB) {
        return 1;
    }

    if (a < b) {
        return -1;
    }

    if (a > b) {
        return 1;
    }

    return 0;
}

/**
 * Returns the sorting key of a group: its first non-empty comment line.
 *
 * @param {object} group Group entry.
 * @returns {string} Group key.
 */
function groupKey(group) {
    const comment = group.comments
        .map((entry) => entry.text.replace(/^\s*\/\/\s?/, '').trim())
        .find((text) => text !== '');

    return comment || '';
}

/**
 * Serializes one region.
 *
 * @param {object} region Region.
 * @param {boolean} sort Whether to sort the region content.
 * @returns {string[]} Region lines.
 */
function serializeRegion(region, sort) {
    const lines = [];

    if (!sort) {
        region.entries.forEach((entry) => {
            if (entry.type === 'group') {
                entry.comments.forEach((comment) => lines.push(comment.text));
            }

            entry.rules.forEach((rule) => lines.push(rule.text));
        });

        return lines;
    }

    const ungrouped = [];

    region.entries.forEach((entry) => {
        if (entry.type === 'ungrouped') {
            ungrouped.push(...entry.rules);
        }
    });

    ungrouped
        .slice()
        .sort((a, b) => compareText(a.text, b.text))
        .forEach((rule) => lines.push(rule.text));

    const groups = region.entries
        .filter((entry) => entry.type === 'group')
        .map((group) => ({
            comments: group.comments,
            key: groupKey(group),
            lineNo: group.lineNo,
            rules: group.rules.slice().sort((a, b) => compareText(a.text, b.text)),
        }))
        .sort((a, b) => compareText(a.key, b.key));

    groups.forEach((group) => {
        group.comments.forEach((comment) => lines.push(comment.text));
        group.rules.forEach((rule) => lines.push(rule.text));
    });

    return lines;
}

/**
 * Serializes a whole parsed file.
 *
 * @param {object} parsed Parsed file.
 * @param {boolean} sort Whether to sort regions.
 * @returns {string} File text.
 */
function serializeFile(parsed, sort) {
    const blocks = [];

    if (parsed.header !== null) {
        blocks.push(parsed.header.lines.join('\n'));
    }

    parsed.items.forEach((item) => {
        if (item.type === 'boundary') {
            blocks.push(item.comments.map((comment) => comment.text).join('\n'));
            return;
        }

        const lines = serializeRegion(item, sort);

        if (lines.length > 0) {
            blocks.push(lines.join('\n'));
        }
    });

    return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '';
}

/**
 * Collects rules that break the order of one region.
 *
 * @param {object} region Region.
 * @returns {Array<{text: string, lineNo: number}>} Out-of-order entries.
 */
function collectRegionOrderErrors(region) {
    const errors = [];
    const ungrouped = [];

    region.entries.forEach((entry) => {
        if (entry.type === 'ungrouped') {
            ungrouped.push(...entry.rules);
        }
    });

    const sortedUngrouped = ungrouped.slice().sort((a, b) => compareText(a.text, b.text));

    for (let index = 0; index < ungrouped.length; index += 1) {
        if (ungrouped[index].text !== sortedUngrouped[index].text) {
            errors.push({
                text: ungrouped[index].text,
                lineNo: ungrouped[index].lineNo,
            });
            break;
        }
    }

    const groups = region.entries
        .filter((entry) => entry.type === 'group')
        .map((group) => ({
            group,
            key: groupKey(group),
        }));
    const sortedGroups = groups.slice().sort((a, b) => compareText(a.key, b.key));

    for (let index = 0; index < groups.length; index += 1) {
        if (groups[index].group !== sortedGroups[index].group) {
            errors.push({
                text: groups[index].key,
                lineNo: groups[index].group.lineNo,
            });
            break;
        }
    }

    groups.forEach(({ group }) => {
        const sortedRules = group.rules.slice().sort((a, b) => compareText(a.text, b.text));

        for (let index = 0; index < group.rules.length; index += 1) {
            if (group.rules[index].text !== sortedRules[index].text) {
                errors.push({
                    text: group.rules[index].text,
                    lineNo: group.rules[index].lineNo,
                });
                break;
            }
        }
    });

    return errors;
}

/**
 * Collects all out-of-order entries of a parsed file.
 *
 * @param {object} parsed Parsed file.
 * @returns {Array<{text: string, lineNo: number}>} Out-of-order entries.
 */
function collectOrderErrors(parsed) {
    const errors = [];

    parsed.items.forEach((item) => {
        if (item.type !== 'region') {
            return;
        }

        const actual = serializeRegion(item, false).join('\n');
        const expected = serializeRegion(item, true).join('\n');

        if (actual === expected) {
            return;
        }

        const details = collectRegionOrderErrors(item);

        if (details.length > 0) {
            errors.push(...details);
        } else {
            errors.push({
                text: '(region order)',
                lineNo: item.lineNo,
            });
        }
    });

    return errors;
}

/**
 * Collects all rules of a parsed file.
 *
 * @param {object[]} items Parsed items.
 * @returns {Array<{text: string, lineNo: number}>} Rules.
 */
function collectRules(items) {
    const rules = [];

    items.forEach((item) => {
        if (item.type === 'boundary') {
            return;
        }

        item.entries.forEach((entry) => {
            rules.push(...entry.rules);
        });
    });

    return rules;
}

/**
 * Collects exact duplicate rules.
 *
 * @param {object[]} items Parsed items.
 * @returns {Array<{text: string, lines: number[]}>} Duplicates.
 */
function collectDuplicates(items) {
    const occurrences = new Map();

    collectRules(items).forEach((rule) => {
        const lines = occurrences.get(rule.text) || [];
        lines.push(rule.lineNo);
        occurrences.set(rule.text, lines);
    });

    return Array.from(occurrences)
        .filter(([, lines]) => lines.length > 1)
        .map(([text, lines]) => ({ text, lines }))
        .sort((a, b) => a.lines[0] - b.lines[0]);
}

/**
 * Finds boundary comment blocks that are not wrapped with `//`.
 *
 * @param {object[]} items Parsed items.
 * @returns {Array<{lineNo: number}>} Unwrapped boundaries.
 */
function collectBoundaryErrors(items) {
    const errors = [];

    items.forEach((item) => {
        if (item.type !== 'boundary') {
            return;
        }

        const comments = item.comments.map((comment) => comment.text);
        const wrapped = comments.length >= 3
            && isBareComment(comments[0])
            && isBareComment(comments[comments.length - 1])
            && comments.slice(1, -1).some((comment) => !isBareComment(comment));

        if (!wrapped) {
            errors.push({ lineNo: item.lineNo });
        }
    });

    return errors;
}

/**
 * Analyzes one exclusion file.
 *
 * @param {object} file Loaded file.
 * @returns {object} Analysis.
 */
function analyzeFile(file) {
    const parsed = parseFile(file.text);

    return {
        file: file.file,
        text: file.text,
        expected: serializeFile(parsed, true),
        orderErrors: collectOrderErrors(parsed),
        duplicates: collectDuplicates(parsed.items),
        boundaryErrors: collectBoundaryErrors(parsed.items),
        formatDiffers: serializeFile(parsed, false) !== file.text,
    };
}

/**
 * Checks whether an analysis has any problem.
 *
 * @param {object} analysis Analysis.
 * @returns {boolean} True when a problem was found.
 */
function hasProblems(analysis) {
    return analysis.orderErrors.length > 0
        || analysis.duplicates.length > 0
        || analysis.boundaryErrors.length > 0
        || analysis.formatDiffers;
}

/**
 * Prints GitHub Actions annotations for the first problems.
 *
 * @param {object[]} analyses File analyses.
 */
function printAnnotations(analyses) {
    const annotations = [];

    const addAnnotation = (text) => {
        if (annotations.length < MAX_ANNOTATIONS) {
            annotations.push(text);
        }
    };

    analyses.forEach((analysis) => {
        analysis.orderErrors.forEach((entry) => {
            addAnnotation(`::error file=${analysis.file},line=${entry.lineNo}::"${entry.text}" is out of order`);
        });

        analysis.duplicates.forEach((duplicate) => {
            addAnnotation(`::error file=${analysis.file},line=${duplicate.lines[0]}::Duplicate rule "${duplicate.text}". Review manually.`);
        });

        analysis.boundaryErrors.forEach((entry) => {
            addAnnotation(`::error file=${analysis.file},line=${entry.lineNo}::Comment block must be wrapped with //.`);
        });

        if (analysis.formatDiffers) {
            addAnnotation(`::error file=${analysis.file}::Formatting differs. Run yarn sort:apply.`);
        }
    });

    annotations.forEach((annotation) => {
        process.stdout.write(`${annotation}\n`);
    });
}

/**
 * Prints the human-readable check summary.
 *
 * @param {object[]} analyses File analyses.
 */
function printSummary(analyses) {
    const sections = [];

    analyses.forEach((analysis) => {
        if (analysis.orderErrors.length > 0) {
            const lines = [`Sorting errors found: ${analysis.file}`];

            analysis.orderErrors.slice(0, MAX_REPORTED_IDS).forEach((entry) => {
                lines.push(`  ${entry.text} (line ${entry.lineNo})`);
            });

            if (analysis.orderErrors.length > MAX_REPORTED_IDS) {
                lines.push(`  ... and ${analysis.orderErrors.length - MAX_REPORTED_IDS} more`);
            }

            sections.push(lines.join('\n'));
        }

        if (analysis.duplicates.length > 0) {
            const lines = [`Duplicate rules: ${analysis.file}`];

            analysis.duplicates.slice(0, MAX_REPORTED_IDS).forEach((duplicate) => {
                lines.push(`  ${duplicate.text} (lines ${duplicate.lines.join(', ')})`);
            });

            if (analysis.duplicates.length > MAX_REPORTED_IDS) {
                lines.push(`  ... and ${analysis.duplicates.length - MAX_REPORTED_IDS} more`);
            }

            lines.push('  Review manually.');
            sections.push(lines.join('\n'));
        }

        analysis.boundaryErrors.forEach((entry) => {
            sections.push(`Comment block must be wrapped with //: ${analysis.file} (line ${entry.lineNo})`);
        });

        if (analysis.formatDiffers) {
            sections.push(`Formatting differs: ${analysis.file}`);
        }
    });

    if (analyses.some((analysis) => analysis.orderErrors.length > 0
        || analysis.boundaryErrors.length > 0
        || analysis.formatDiffers)) {
        sections.push('Run `yarn sort:apply` to fix the files, then stage the changes.');
    }

    if (sections.length > 0) {
        process.stderr.write(`${sections.join('\n\n')}\n`);
    }
}

/**
 * Checks order, duplicates, and formatting.
 *
 * @param {object[]} analyses File analyses.
 * @returns {number} Process exit code.
 */
function checkFiles(analyses) {
    if (process.env.GITHUB_ACTIONS === 'true') {
        printAnnotations(analyses);
    }

    printSummary(analyses);

    if (analyses.some((analysis) => hasProblems(analysis))) {
        return 1;
    }

    return 0;
}

/**
 * Writes the normalized files.
 *
 * @param {object[]} analyses File analyses.
 * @param {string} cwd Working directory.
 */
function applyChanges(analyses, cwd) {
    analyses.forEach((analysis) => {
        if (analysis.expected === analysis.text) {
            return;
        }

        try {
            fs.writeFileSync(path.join(cwd, analysis.file), analysis.expected, 'utf8');
        } catch (error) {
            throw new Error(`Cannot write ${analysis.file}: ${error.message}`);
        }
    });
}

/**
 * Reads every exclusion file with the requested selector.
 *
 * @param {string} cwd Working directory.
 * @param {object} selector Source selector.
 * @returns {object[]} Loaded files.
 */
function loadFiles(cwd, selector) {
    return listSourceFiles(cwd, selector).map((file) => ({
        file,
        text: readSource(cwd, file, selector),
    }));
}

/**
 * Reads the CLI mode.
 *
 * @param {string[]} args Command line arguments.
 * @returns {string|null} Mode or null when the arguments are invalid.
 */
function parseMode(args) {
    const hasCheck = args.includes('--check');
    const hasApply = args.includes('--apply');

    if (args.length !== 1 || hasCheck === hasApply) {
        return null;
    }

    return hasCheck ? 'check' : 'apply';
}

/**
 * Runs the CLI.
 *
 * @returns {number} Process exit code.
 */
function main() {
    const parsed = parseSelector(process.argv.slice(2));

    if (parsed.error) {
        process.stderr.write(`${parsed.error}\n${USAGE}\n`);
        return 2;
    }

    const mode = parseMode(parsed.remaining);

    if (mode === null) {
        process.stderr.write(`${USAGE}\n`);
        return 2;
    }

    if (mode === 'apply' && parsed.selector.kind !== 'worktree') {
        process.stderr.write(`--apply works only with the working tree.\n${USAGE}\n`);
        return 2;
    }

    let analyses;

    try {
        analyses = loadFiles(process.cwd(), parsed.selector).map((file) => analyzeFile(file));
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        return 2;
    }

    if (mode === 'apply') {
        try {
            applyChanges(analyses, process.cwd());
        } catch (error) {
            process.stderr.write(`${error.message}\n`);
            return 2;
        }

        return 0;
    }

    return checkFiles(analyses);
}

process.exitCode = main();
