---
title: Conventions
description: How code, comments, commits and interface text are written in NetDash Toolkit.
---

Prettier and ESLint decide the formatting. A hook runs both on the files you commit, and lint warnings in those files stop the commit. The rest is below.

## Code

- TypeScript, with logic in `lib/` as plain functions and as little as possible in components.
- Comments are lower case, one short line, and say why. Most code needs none.
- Use what is in `components/ui/` before you write something new: `Field` ties a label, a hint and an error to an input, and `ExportMenu` handles downloads.
- Copy through `lib/clipboard.ts` and download through `lib/download.ts`.
- Colours come from the tokens in `app/globals.css`. Raw Tailwind colours fail a test.

## Honest results

- Never show a guess as a measurement. If a value is an estimate, say so next to it.
- "Could not check" and "not found" are different answers. A failed request must not look like a clean result.
- Say where a result came from: which service, from where and when.
- Do not repeat what the note under the title already says about where data goes.

## Text in the interface

- Short, plain sentences in sentence case. Explain a term the first time it matters.
- Start with the answer, then the evidence.
- An error says what is wrong and what to do about it: "Ports run from 1 to 65535", not "Invalid input".

## Commits

[Conventional commits](https://www.conventionalcommits.org/), in lower case:

```text
fix(dns): keep the resolver when the record type changes

- short points about what changed and why
```

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`.

## These docs

- Say what is true today. History belongs in the [changelog](https://github.com/sunnypatell/netdash-toolkit/blob/main/CHANGELOG.md).
- Link inside the docs with the full path and a slash at the end, such as `/docs/results/dns/`.
- Load nothing from other sites. The desktop app shows the same pages without a connection.
- Do not edit the pages under **Tools**. They are written from the registry.
