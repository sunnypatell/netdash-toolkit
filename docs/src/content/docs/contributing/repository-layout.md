---
title: Repository layout
description: Where things live in the NetDash Toolkit repository, and how to add a tool.
---

| Path                         | What is there                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `app/`                       | Next.js routes. Each tool has its own in `app/(shell)/tools/`                       |
| `components/tools/`          | The tools: one file each, or a folder with `index.tsx` when there are several parts |
| `components/ui/`             | Shared pieces such as fields, buttons, result cards and the export menu             |
| `lib/`                       | The logic: address math, parsers, config generators. No React in most of it         |
| `lib/registry/`              | The list of tools, one file for each category                                       |
| `lib/net/`                   | Everything that uses the network                                                    |
| `lib/net/services.ts`        | Every outside service, what it is for and what it receives                          |
| `contexts/`, `lib/projects/` | Accounts, projects and syncing                                                      |
| `electron/`                  | The desktop app: the window in `main.ts`, the network operations in `network/`      |
| `types/desktop.ts`           | The contract between the page and the desktop app                                   |
| `public/data/oui/`           | The IEEE list of hardware makers, built by `scripts/build-oui.mjs`                  |
| `scripts/release/`           | Build and release scripts                                                           |
| `tests/`                     | Unit tests, component tests, and tests for the database rules                       |
| `docs/`                      | This site: an Astro project with its own lockfile                                   |

## The registry

The sidebar, the search, the home page, the sitemap, the About page and the tool pages of these docs all read [`lib/tool-registry.ts`](https://github.com/sunnypatell/netdash-toolkit/blob/main/lib/tool-registry.ts), which joins the files in `lib/registry/`. A tool is described once.

## Requests

Tools do not call `fetch` themselves. They use a client in `lib/net/`, which goes through `lib/net/request.ts`. That gives every request a timeout, a way to cancel it, and the same wording when it fails. In the desktop app, `lib/desktop.ts` starts the native operations.

## Add a tool

1. Write the logic in `lib/`, with tests in `tests/unit/`.
2. Write the component in `components/tools/<slug>.tsx`, or in `components/tools/<slug>/index.tsx`.
3. Add its page in `app/(shell)/tools/<slug>/page.tsx`. Copy one that exists.
4. Add an entry to the file of its category in `lib/registry/`. If it uses the network, list the hosts under `runtime.thirdParty`.
5. Describe a new host in `lib/net/services.ts`, and add it to the table in `.github/SECURITY.md`.
6. Add a title and description for search engines in `lib/tool-search-copy.ts`.
7. Run `pnpm validate`.

The tests then load the tool, check it for accessibility problems, and compare its registry entry with its code. They fail if a tool says it is offline and is not, or offers to save to a project and cannot.
