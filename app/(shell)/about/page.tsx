import changelog from "@/data/changelog.json"
import { REPO_URL, SITE_NAME, pageMetadata } from "@/lib/site"
import { offlineToolCount, tools } from "@/lib/tool-registry"
import { Bullets, Clause, Terms, TextLink } from "../legal/document"

export const metadata = pageMetadata({
  title: "About",
  description:
    "What NetDash Toolkit is, who makes it, how it stays free, what the desktop app adds, and what changed in each release.",
  path: "/about",
})

const RELEASES_URL = `${REPO_URL}/releases`
const RECENT = 3

const recent = changelog.releases.slice(0, RECENT)
const older = changelog.releases.slice(RECENT)

const desktopExtras = tools.flatMap((tool): [string, string][] => {
  const extras = (tool.runtime?.desktopOnly ?? []).join("; ")
  return extras ? [[tool.title, extras[0].toUpperCase() + extras.slice(1)]] : []
})

export default function AboutPage() {
  return (
    <article className="max-w-3xl space-y-8">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold text-balance">About {SITE_NAME}</h1>
        <p className="text-pretty">
          {tools.length} tools for working with networks: look up an address or a domain, test a
          connection, plan an address range, or read a certificate. They are free, with no ads, and
          work without an account.
        </p>
      </header>

      <Clause title="How it works" id="how">
        <p>
          NetDash is a set of web pages with no server of its own behind them. {offlineToolCount()}{" "}
          of the {tools.length} tools do all their work in your browser. The others ask public
          services directly, and name them under their title. The{" "}
          <TextLink href="/legal/privacy/">privacy page</TextLink> lists every one of them.
        </p>
        <p>
          The source code is <TextLink href={REPO_URL}>on GitHub</TextLink> under the MIT License,
          so you can check what a tool does, and the <TextLink href="/docs/">docs</TextLink> explain
          how each one gets its answer.
        </p>
      </Clause>

      <Clause title="Who makes it" id="who">
        <p>
          Sunny Patel, as an independent student project. It began as a subnet calculator and kept
          growing. It is not a company, and none of the services it asks runs or endorses it.
        </p>
        <p>
          More from Sunny: <TextLink href="https://www.sunnypatel.net/">portfolio</TextLink>,{" "}
          <TextLink href="https://github.com/sunnypatell">GitHub</TextLink> and{" "}
          <TextLink href="https://www.linkedin.com/in/sunny-patel-30b460204/">LinkedIn</TextLink>.
        </p>
      </Clause>

      <Clause title="How it stays free" id="free">
        <p>
          The pages are static files, which cost little to host, and the tools rely on services that
          are free to use, listed under <TextLink href="/legal/credits/">credits</TextLink>. Nothing
          is sold.
        </p>
        <p>
          If you want to help, you can give through{" "}
          <TextLink href="https://github.com/sponsors/sunnypatell">GitHub Sponsors</TextLink> or{" "}
          <TextLink href="https://buymeacoffee.com/sunnypatell">Buy Me a Coffee</TextLink>. It is a
          gift: it buys no feature, support or priority.
        </p>
      </Clause>

      <Clause title="What the desktop app adds" id="desktop">
        <p>
          The app for Windows, macOS and Linux has the same tools. These can do more in it, because
          a browser is not allowed to:
        </p>
        <Terms items={desktopExtras} />
        <p>
          <TextLink href={`${RELEASES_URL}/latest`}>Download the latest release</TextLink>. The
          macOS build is not notarized by Apple, so macOS blocks it the first time: allow it under
          Privacy &amp; Security in System Settings. The release page has checksums and build
          provenance to check a download against. The app looks for a new version only when you
          choose that in its menu.
        </p>
      </Clause>

      <Clause title="Accessibility" id="accessibility">
        <p>
          The goal is WCAG 2.2 level AA. Automated tests check every tool on each change, but they
          cannot find every problem. The{" "}
          <TextLink href="/docs/accessibility-conformance/">conformance record</TextLink> says what
          was checked, how, and what still has to be. If something gets in your way,{" "}
          <TextLink href={`${REPO_URL}/issues`}>open an issue</TextLink>.
        </p>
      </Clause>

      <Clause title="Changelog" id="changelog">
        <div className="space-y-5">
          {recent.map((release) => (
            <section key={release.version} className="space-y-2">
              <h3 className="font-medium">
                <span className="tabular">{release.version}</span> {release.title}
              </h3>
              <Bullets>
                {release.changes.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </Bullets>
            </section>
          ))}
        </div>
        <details>
          <summary className="text-link focus-visible:ring-ring w-fit cursor-pointer rounded-sm py-1 outline-none focus-visible:ring-2">
            {older.length} older releases
          </summary>
          <ul className="space-y-1 pt-2">
            {older.map((release) => (
              <li key={release.version} className="grid grid-cols-[4rem_minmax(0,1fr)]">
                <span className="tabular">{release.version}</span>
                <span>{release.title}</span>
              </li>
            ))}
          </ul>
        </details>
        <p>
          <TextLink href={RELEASES_URL}>All releases on GitHub</TextLink> have dates, downloads and
          notes.
        </p>
      </Clause>
    </article>
  )
}
