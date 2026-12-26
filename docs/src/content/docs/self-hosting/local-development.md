---
title: Run it locally or host it
description: Set up NetDash Toolkit from source, build the static site, and put it on your own host.
---

NetDash Toolkit is a Next.js app that builds to static files. It has no server, no database and no settings you must fill in.

## Run it

You need Node.js 22.23.4 or later (`.nvmrc` has the version CI uses) and pnpm 12. `corepack enable` gets the right pnpm.

```bash
git clone https://github.com/sunnypatell/netdash-toolkit.git
cd netdash-toolkit
pnpm install
pnpm dev
```

Open <http://localhost:3000>. The docs at `/docs/` are a separate site and are not there until you run `pnpm build:docs` once.

## Build it

| Command           | Result                                                          |
| ----------------- | --------------------------------------------------------------- |
| `pnpm build`      | The docs, then the app, as static files in `out/`               |
| `pnpm build:app`  | The app alone, with the docs from the last `pnpm build:docs`    |
| `pnpm build:docs` | The docs alone, copied to `public/docs/` for the next app build |

`pnpm start` does not exist, because there is no server to start. To look at a build, point any static file server at `out/`, such as `pnpm dlx serve out`.

## Host it

Put `out/` on any static host. Two things to set there:

- **Folders.** Serve `index.html` for a path that ends in `/`. The app uses such paths everywhere.
- **Headers.** The security headers live in [`vercel.json`](https://github.com/sunnypatell/netdash-toolkit/blob/main/vercel.json), and only Vercel reads that file. Copy its `headers` to your own server, above all the `Content-Security-Policy`.

Then change `SITE_URL` in `lib/site.ts`, or share links and the sitemap keep pointing at the original site. The app also loads Vercel Web Analytics, which does nothing on another host. The legal pages describe the original site, so replace them with your own.

## Accounts

Accounts are optional and off by default. To turn them on, make a Firebase project, copy `.env.example` to `.env.local` and fill it in. The comments in that file list the steps. Then deploy the database rules and indexes:

```bash
npx firebase-tools@latest deploy --only firestore --project your-project-id
```

Links in account emails open a page that Firebase hosts. The app has its own at `/auth/action/`. To use it, set it as the action URL in the Firebase console, under **Authentication**, then **Templates**. Firebase currently refuses that change for many projects, and its own page works just as well.

Without these settings there is no sign-in button, and nothing contacts Firebase.

## Work on the docs

```bash
cd docs
pnpm install
pnpm dev
```

The pages under **Tools** are written from the tool registry at every start, so change the registry instead. The docs build fails when a page states a wrong number of tools or links to a page that does not exist.
