# Contributing

Bug reports, corrections and pull requests are welcome. For anything large, open an issue first, so that nobody writes something that does not fit. This is a student project that I maintain in my spare time, so an answer can take a while.

Please follow the [code of conduct](CODE_OF_CONDUCT.md). Report security problems [privately](.github/SECURITY.md), not in an issue.

## Set up

You need Node.js 22.23.4 or later (`.nvmrc` has the version CI uses) and pnpm 12. `corepack enable` gets the exact pnpm version from `package.json`.

```bash
git clone https://github.com/sunnypatell/netdash-toolkit.git
cd netdash-toolkit
pnpm install
pnpm dev        # http://localhost:3000
```

No settings or keys are needed. Accounts stay off until you add your own Firebase project, see `.env.example`.

## Commands

| Command               | What it does                                                          |
| --------------------- | --------------------------------------------------------------------- |
| `pnpm validate`       | formatting, lint, types, desktop code and tests, the same as in CI    |
| `pnpm validate:full`  | the same, then the full build                                         |
| `pnpm format`         | formats everything with Prettier                                      |
| `pnpm lint:fix`       | fixes what ESLint can fix                                             |
| `pnpm test:watch`     | tests, again on every change                                          |
| `pnpm test:rules`     | tests `firestore.rules` in the emulator, needs Java 25 or later       |
| `pnpm build`          | docs and app, as static files in `out/`                               |
| `pnpm build:docs`     | the docs only                                                         |
| `pnpm electron:dev`   | the desktop app on the dev server                                     |
| `pnpm electron:pack`  | the packed desktop app without installers, from the last `pnpm build` |
| `pnpm electron:smoke` | starts the packed app and checks that it works                        |

There is no `pnpm start`, because the site has no server. In `electron:dev`, pages reload as you edit, but the main process is compiled once at the start: restart it after a change in `electron/`.

Only the maintainer releases, with `pnpm release`. [RELEASING.md](RELEASING.md) has the steps.

The app uses Next.js 16, React 19, TypeScript 6, Tailwind CSS 4 and Electron 45.

## Where things are

Logic is in `lib/`, tools in `components/tools/`, the list of tools in `lib/registry/`, network code in `lib/net/` and the desktop app in `electron/`. The docs explain the [layout and how to add a tool](https://netdash-toolkit.vercel.app/docs/contributing/repository-layout/), the [tests](https://netdash-toolkit.vercel.app/docs/contributing/tests-and-gates/) and the [conventions](https://netdash-toolkit.vercel.app/docs/contributing/conventions/).

The ones that matter most:

- New logic in `lib/` comes with tests in `tests/unit/`.
- A tool never shows a guess as a measurement, or a failed request as a clean result.
- A new outside service goes in `lib/net/services.ts` and in the table in `.github/SECURITY.md`. A test checks both.
- Comments say why, in one short line. Most code needs none.

## Pull requests

1. Branch from `main`, with a name such as `fix/dns-timeout`.
2. Run `pnpm validate`, and `pnpm validate:full` if you changed the build.
3. Write commits as [conventional commits](https://www.conventionalcommits.org/): `fix(dns): keep the resolver when the record type changes`.
4. Say what changed, why, and how you checked it. For a change in `electron/`, name the systems you ran it on.

What you contribute is licensed under the [MIT License](LICENSE), like the rest.
