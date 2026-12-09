# HTTPS filtering

## Table of contents

- [What does this repo contain?](#what-does-this-repo-contain)
- [What is HTTPS?](#what-is-https)
- [Why should it be filtered?](#why-should-it-be-filtered)
- [How does the filtering of encrypted traffic work?](#how-does-the-filtering-of-encrypted-traffic-work)
- [Does my traffic stay secure and encrypted?](#does-my-traffic-stay-secure-and-encrypted)
- [How to generate lists](#how-to-generate-lists)
- [Workflow](#workflow)
- [Sorting](#sorting)
  - [File format](#file-format)
  - [Header](#header)
  - [Boundaries and regions](#boundaries-and-regions)
  - [Order](#order)
  - [Comparator](#comparator)
  - [Normalization](#normalization)
  - [Duplicates](#duplicates)
  - [Commands](#commands)
- [Git hooks](#git-hooks)
- [CI](#ci)
- [How the list gets updated in the AdGuard apps](#how-the-list-gets-updated-in-the-adguard-apps)
- [HTTPS exclusions syntax](#https-exclusions-syntax)
  - [General terms](#general-terms)
  - [Examples](#examples)

## What does this repo contain?

By default, AdGuard doesn't filter websites of financial services and websites with important personal data.
This repo contains the list of excluded websites.

Here is a detailed description of how it works: https://kb.adguard.com/en/general/https-filtering.

If you want us to add any domain into this list, please create a [new issue](https://github.com/AdguardTeam/HttpsExclusions/issues/new).

## What is HTTPS?

HTTPS is similar to HTTP (Hyper Text Transfer Protocol), but using an encryption protocol (called SSL/TLS), as indicated by the last letter S (Secure). This protocol is used for the transmission of sensitive information, such as MasterCard/Visa card numbers and personal data.

## Why should it be filtered?

Now more and more websites, blogs, and social networks are switching to HTTPS. Then, following blogs and websites, more and more ad networks are switching to HTTPS as well, because it is necessary to display ads on the sites working over HTTPS.

The following are examples of popular websites, where ads cannot be removed without HTTPS filtering: youtube.com, facebook.com and twitter.com.

## How does the filtering of encrypted traffic work?

If this was easy, HTTPS wouldn't be secure. In order to filter secure traffic, AdGuard will create two secure connections. One to a browser, or other application; and another to a server. It is important that in this case the browser "trusts" AdGuard and its created connection. For this purpose Adguard generates and installs a special root certificate in the system and, if necessary, in certain browsers e.g. Firefox.

## Does my traffic stay secure and encrypted?

Of course! Your connection to the remote server stays encrypted and secure. Just like a browser AdGuard checks the server certificate before starting to filter it.

There are two modes of HTTPS filtering:

* Filter ONLY connections to domains on the blacklist.
* Filter ALL connections EXCEPT those to domains on the whitelist. We have pre-added domains of financial institutions and banks there, and this list will be updated in the future.

## How to generate lists

```
git clone https://github.com/AdguardTeam/HttpsExclusions.git
cd HttpsExclusions
node index.js
```

Check the `dist` folder for the output.

## Workflow

1. Fork the repository.
2. Create a branch named `fix/issueNumber_domain`. For example,
   `fix/596_example.com`.
3. Add or change rules in the correct `exclusions/*.txt` file.
4. Run `yarn sort:apply`.
5. Commit with the message `Fix #issueNumber domain`. For example,
   `Fix #596 example.com`.
6. Open a pull request.

## Sorting

The `scripts/sort-exclusions.mjs` script checks every `exclusions/*.txt` file
and keeps the files in a deterministic order.

### File format

- A rule is a non-empty line that does not start with `//`.
- A comment is a line whose trimmed text starts with `//`.
- The script never sorts comments.

### Header

A file can start with a wrapped comment block. The first line is `//`, then
one or more title lines, then a closing `//` line.

```
//
// Android specific exclusions
// Sections:
//  - Common
//  - Specific Exclusions for Applications
//
```

A file can have no header.

All lines after the header belong to the content, even when no blank line
follows the header.

### Boundaries and regions

- A comment block directly above rules is a group. The comment lines belong
  to those rules.
- A comment block with a blank line after it is a boundary. A boundary must be
  wrapped. The first line is `//`, the last line is `//`, and at least one
  line between them is not empty. `yarn sort:check` reports a formatting error
  when a boundary is not wrapped. `yarn sort:apply` does not wrap a boundary.
  Wrap the boundary by hand.
- A boundary stays in its position. The script does not sort a boundary.
- A boundary splits a file into independent regions.

### Order

The script sorts each region independently:

- First, the ungrouped rules. An ungrouped rule has no comment directly above
  it.
- Then, the groups. Each group is placed by its first non-empty comment line,
  without the `//` prefix. Groups whose comments are issue links are ordered
  by that link. The comments move with their group.
- The rules inside a group are sorted.
- The comment lines of a group keep their original order.

For example, a `// Alpha app` group is placed before a `// Zebra app` group.
Adding a rule to a group does not move the group; adding or changing a comment
can.

### Comparator

The script compares rule lines and comment keys (the first non-empty comment
line of a group) with the JavaScript `<` operator on `line.toLowerCase()`.
For ASCII text, this gives byte order. When the lowercase forms are equal, the
script compares the raw lines. The order is lexicographic, not natural.

A quoted rule keeps its quote character. For example, `"example.com"` sorts
before `example.com` because the quote character is before letters.

### Normalization

`yarn sort:apply` writes the files in this form:

- LF line endings, UTF-8, and no BOM.
- One `\n` at the end of the file.
- One blank line around the header and each boundary.
- No blank lines between groups in one region.
- No leading or trailing blank lines.

The script also removes a BOM, removes extra blank lines, and normalizes CRLF
line endings.

### Duplicates

An exact duplicate rule in one file is an error. The script trims each rule
before it compares the rules. `yarn sort:check` reports the file and the line
numbers. `yarn sort:apply` does not remove duplicates. Remove a duplicate by
hand.

### Commands

```
yarn sort:check
yarn sort:apply
node scripts/sort-exclusions.mjs --check --staged
node scripts/sort-exclusions.mjs --check --rev <sha>
```

- `yarn sort:check` checks all `exclusions/*.txt` files. It does not write
  files.
- `yarn sort:apply` sorts and normalizes all `exclusions/*.txt` files in the
  working tree.
- `--check` exits with code 0 when there is no problem. It exits with code 1
  for an order, format, or duplicate error. It exits with code 2 for a usage
  or input error.
- `--apply` works only on the working tree. It rejects `--staged` and `--rev`.
- `--staged` reads the staged index.
- `--rev <sha>` reads a commit.

## Git hooks

The `prepare` script installs the hooks with husky. The hooks are in
`.husky/`.

- `pre-commit` runs `node scripts/sort-exclusions.mjs --check --staged`.
- `pre-push` runs `node scripts/sort-exclusions.mjs --check --rev "$local_sha"`
  for each ref that a push sends.

## CI

The `.github/workflows/build.yml` workflow runs on a push to `master` and on
each pull request. It installs the dependencies and runs these commands:

```
yarn sort:check
yarn test
node index.js
```

## How the list gets updated in the AdGuard apps

The list of HTTPS exclusions gets updated automatically when a new version of the app is released. For the new version, current exclusions from this repository are fetched and set as default.

Note: the HTTPS exclusions list gets updated in **compile-time** because it is built into the application.

When you update AdGuard, the exclusion list will be updated **unless you modified it before**. If you have made changes to it, you won't get any updates.

## HTTPS exclusions syntax

Each line in the exclusion list defines a rule to disable HTTPS filtering for a specific domain in all or in a specific application.

### General terms

* One rule per line.
* A rule without the `$app` modifier is applied system-wide.
* Lines starting with `//` are treated as comments.
* Each non-comment line represents one rule.
* Rules can target domains or exact domains. Quotes `"..."` used to apply a rule to exact domain.
* The scope of the rule may be limited to a specific app or a list of apps, separated by `|`. Format: `domain[$app=package1|package2]`

### Examples

* Exclude a domain and all subdomains

```adblock
example.com
```

* Exclude only the exact domain, without subdomains

```adblock
"example.com"
```

* Exclude a domain and all subdomains only in a specific apps

```adblock
example.com$app=com.android.chrome
example.com$app=com.android.chrome|org.mozilla.firefox
```

* Exclude only the exact domain in Firefox only

```adblock
"example.com"$app=org.mozilla.firefox
```
