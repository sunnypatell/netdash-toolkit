---
title: Tests and checks
description: What pnpm validate runs, what CI adds, and how the tests are organised.
---

`pnpm validate` runs what the first CI job runs: formatting, lint, types, the desktop code and all tests. If it passes on your machine, that job should pass too. Add the build with `pnpm validate:full`.

## In CI

| Job                 | Runs on               | What it does                                                                                  |
| ------------------- | --------------------- | --------------------------------------------------------------------------------------------- |
| **Quality**         | Linux                 | Everything in `pnpm validate`                                                                 |
| **Build**           | Linux                 | `pnpm build`, docs included, then packs the desktop app                                       |
| **Firestore rules** | Linux                 | Tests `firestore.rules` in the emulator                                                       |
| **Desktop**         | Windows, macOS, Linux | Packs the app, starts it and runs one network operation. Windows and macOS also run the tests |

A pull request needs Quality and Build to pass. The desktop job waits until the pull request is no longer a draft, and is skipped when only documentation changed.

Other workflows scan the code with CodeQL, review new dependencies, check the workflows themselves and publish an OpenSSF score.

## Tests

| Command                | What it runs                                                      |
| ---------------------- | ----------------------------------------------------------------- |
| `pnpm test`            | Both projects below                                               |
| `pnpm test:unit`       | `tests/unit/`: logic, parsers and rules about the source, in Node |
| `pnpm test:components` | `tests/components/`: the tools and dialogs, in happy-dom          |
| `pnpm test:watch`      | Both, again on every change                                       |
| `pnpm test:rules`      | `tests/rules/`, in the Firestore emulator. Needs Java 25 or later |

To run one file: `pnpm exec vitest run tests/unit/mtu.test.ts`.

Tests do not ask real services. The answers are fixed in the test, and output of system commands comes from `tests/fixtures/`, with Windows, macOS and Linux versions. The time zone is set to `America/Toronto`, because in UTC a mistake with local time would go unnoticed.

## Checks that read the source

Some tests compare files with each other, so that one cannot change without the other:

- `tool-registry.test.ts`: a tool marked as offline makes no request, and every tool has a page and a component.
- `csp.test.ts`: every host in the code is in `lib/net/services.ts` and in `SECURITY.md`, and the website and the desktop app send the same security policy.
- `contrast.test.ts`: the colours in `app/globals.css` have enough contrast in both themes.
- `wcag-*.test.ts`: rules about focus, target size, keyboard use and more. The [conformance record](/docs/accessibility-conformance/) rests on them.

## Waiting for a tool to load

Component tests load every tool and wait until it has settled, with `settled()` from `tests/components/settle.ts`. If part of your tool loads later, mark its placeholder with `data-panel-fallback`. The wait also looks for the word "loading", but a placeholder can say anything, so only the marker is reliable. Without it, a test can check an empty shell and pass.

## In the docs

`pnpm build:docs` fails when a page or the README states a number of tools that the registry does not have, or when a link inside the docs leads nowhere. `pnpm --dir docs check:counts --fix` corrects the numbers.
