import type { ReactNode } from "react"
import { SERVICES, VARIABLE_HOSTS } from "@/lib/net/services"
import { pageMetadata } from "@/lib/site"
import { offlineToolCount, tools } from "@/lib/tool-registry"
import {
  Bullets,
  Clause,
  ContactClause,
  LegalPage,
  Terms,
  TextLink,
  ToolLink,
  legalPage,
} from "../document"

const PATH = "/legal/privacy/"

export const metadata = pageMetadata({
  title: legalPage(PATH).title,
  description:
    "What NetDash Toolkit does with what you type, every outside service that receives it, what stays in your browser, and what an account stores.",
  path: PATH,
})

const startedByLink = tools.filter((tool) => tool.runtime?.starts === "link")

const SENDS = [
  [
    "Calculators, converters, generators and references",
    "Nothing. They work in your browser, also offline once you have opened the page.",
  ],
  [
    "DNS, email and blocklist checks",
    "The names and addresses you check, to public DNS services such as Cloudflare and Google. The blocklist check also asks two abuse databases. DNS answers from other places and mail policy files come through Globalping, which is described below.",
  ],
  [
    "Lookups of domains, addresses, networks and vulnerabilities",
    "What you look up, to registries and public databases.",
  ],
  [
    "Ping, traceroute, port, header, redirect and certificate checks",
    "The host you name, to Globalping, whose volunteers' machines run the test. A header, security or redirect check sends the full web address, so do not check a private link. Globalping treats what you test and the results as public, and may publish them. If it cannot do the job, a similar service named on the page receives the same instead.",
  ],
  [
    "Tests of your own connection",
    "Test traffic from your connection, to Cloudflare, a few other well-known sites and any site you enter yourself. Your own address, to services that say where it is and who runs it.",
  ],
] as const

const IN_BROWSER = [
  ["Projects", "What you save, with your notes, and copies of projects shared with you."],
  ["Tools you used", "The last six with what you last typed in them, and the ones you pinned."],
  [
    "Speed test history and settings",
    "Past speed test results, test locations you picked, the project you last saved to, the theme, the menu layout and whether the / shortcut is on.",
  ],
  [
    "Pages you opened",
    "The pages themselves, so they open without a connection. What you typed and your results are not in them.",
  ],
  [
    "Some recent answers",
    "Kept for this tab only, so that asking twice does not use up a free service.",
  ],
  [
    "Your Globalping token",
    "Only if you add one. It goes to Globalping with each test, and to nobody else.",
  ],
  [
    "Your sign-in",
    "Only if you use an account: the session, and a note of your account id and email address. Both go when you sign out.",
  ],
] as const

const ACCOUNT = [
  [
    "To sign you in",
    "Your email address and a password, which goes straight to Google and is not stored by the project. If you sign in with Google instead: the name, email address and picture from that account.",
  ],
  [
    "Your projects",
    "Their names, descriptions, tags, notes and saved results, when they changed, and your email address as the owner.",
  ],
  [
    "Sharing",
    "For each share: both email addresses, the project name and what the other person may do. Everyone on a shared project can get the email addresses of its owner and of the others on it.",
  ],
  [
    "Being found",
    "Once your address is verified, an entry with your address, your account id and the time it was written lets a signed-in person who types the address exactly find that it has an account, so that they can share with you. An entry from before version 4 of NetDash can also show the name and picture the account had then, and works without a verified address. The first time you open version 4 signed in with a verified address, it is written again without them.",
  ],
] as const

function ServiceRow({
  name,
  host,
  purpose,
  receives,
}: {
  name: ReactNode
  host?: string
  purpose: string
  receives: string
}) {
  return (
    <li className="gap-x-6 py-2.5 text-sm sm:grid sm:grid-cols-[14rem_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="font-medium">{name}</div>
        {host && <div className="text-muted-foreground font-mono text-xs break-all">{host}</div>}
      </div>
      <div className="text-pretty">
        <p>Receives: {receives}</p>
        <p className="text-muted-foreground">Purpose: {purpose}</p>
      </div>
    </li>
  )
}

export default function PrivacyPage() {
  return (
    <LegalPage
      path={PATH}
      lead="In short: no account is needed, there are no ads, and nothing is sold. NetDash runs no server of its own. A tool that needs outside data asks the service that has it, straight from your browser."
    >
      <p>
        On this page: <TextLink href="#tools">what each kind of tool sends</TextLink>,{" "}
        <TextLink href="#account">what an account stores</TextLink>,{" "}
        <TextLink href="#delete">how to delete it</TextLink> and{" "}
        <TextLink href="#services">every service the tools ask</TextLink>.
      </p>

      <Clause title="What you type" id="input">
        <p>
          {offlineToolCount()} of the {tools.length} tools do all their work in your browser. The
          others name the services they ask under their title, and those services receive what you
          enter.
        </p>
        <p>
          Many tools keep what you typed in the page address, so that you can bookmark or share a
          result. When that address is opened or reloaded, Vercel, the company that hosts the site,
          receives it as part of the request, as any web host would. The tools for passwords,
          tokens, keys, JSON, certificates, captured packets and email headers keep that text out of
          the address. Most others do not, so leave secrets out of them.
        </p>
      </Clause>

      <Clause title="What each kind of tool sends" id="tools">
        <Terms items={SENDS} />
        <p>
          Most tools wait until you press the button. <ToolLink slug="my-connection" /> looks up
          your own address as soon as it opens. A link that already names something to look up
          starts these by itself:{" "}
          {startedByLink.map((tool, index) => (
            <span key={tool.slug}>
              {index > 0 && ", "}
              <ToolLink slug={tool.slug} />
            </span>
          ))}
          .
        </p>
        <p>
          Every service a tool asks also sees your IP address and basic browser details, as any site
          you visit does. How long it keeps them is up to its own policy.
        </p>
      </Clause>

      <Clause title="Visiting the site" id="visiting">
        <p>
          <strong>Hosting.</strong> Vercel receives your IP address, browser details and the address
          of each page you open. Its{" "}
          <TextLink href="https://vercel.com/legal/privacy-policy">privacy notice</TextLink> covers
          what it does with them. The project keeps no copy.
        </p>
        <p>
          <strong>Page counts.</strong> Vercel Web Analytics counts page views. It records the page
          without anything you typed, the site that linked you here, your approximate location, and
          your browser, system and type of device. It uses no cookies. It tells visitors apart with
          a code made from the request, which Vercel{" "}
          <TextLink href="https://vercel.com/docs/analytics/privacy-policy">
            discards after 24 hours
          </TextLink>
          . It does not load if your browser sends Do Not Track or Global Privacy Control, and never
          in the desktop app.
        </p>
        <p>
          <strong>Sign-in.</strong> On the website, Google&apos;s sign-in script loads when you open
          the sign-in box. Its sign-in window, with a second script, loads when you choose Continue
          with Google or confirm that a Google account is yours. On phones and in Safari, that
          second script loads earlier, as you open the sign-in box. Google may then set cookies of
          its own. No other visit loads these scripts, even while you are signed in.
        </p>
        <p>
          The links in account emails open a page that Google runs for this project. Google&apos;s
          account service is also asked on each visit while you stay signed in, to check that your
          session still holds.
        </p>
        <p>
          <strong>Nothing else.</strong> Fonts and all other scripts come from the site itself, and
          NetDash sets no cookies.
        </p>
      </Clause>

      <Clause title="What stays in your browser" id="browser">
        <Terms items={IN_BROWSER} />
        <p>
          This is kept on your device, where anyone who uses the same browser profile can see it.
          Signing in copies your projects to your account. Clearing this site&apos;s data in your
          browser removes everything listed here.
        </p>
        <p>
          Signing out also removes the copies of projects shared with you, and asks whether your own
          projects stay. Projects that stay still hold your account id, your email address and the
          email addresses of the people you share them with. If Google ends your session, for
          example because you reset your password on another device, nothing is asked or removed.
          Sign in and out again to do that.
        </p>
        <p>
          The desktop app keeps the same things in its own folder on your computer, apart from the
          pages, which come with the app. It looks for a new version only when you choose that in
          its menu, by asking GitHub.
        </p>
      </Clause>

      <Clause title="If you make an account" id="account">
        <p>
          An account does one thing: it keeps your projects in sync between devices and lets you
          share them. It stores:
        </p>
        <Terms items={ACCOUNT} />
        <p>
          This is used to run your account and for nothing else. The only emails you get are the
          ones the account needs: to verify your address, reset your password or change your
          address. You need to be 13 or older to make an account, or older where the law of the
          place you live sets a higher age. If a younger child has made one, get in touch and it
          will be deleted.
        </p>
        <p>
          <strong>Where it is.</strong> Google Firebase stores all of it in the United States:
          projects in a data region that spans Iowa, Oklahoma and South Carolina, and sign-in data
          in Google&apos;s US data centres. Authorities there may be able to get access to it under
          US law. Google also{" "}
          <TextLink href="https://firebase.google.com/support/privacy">
            keeps the IP addresses of sign-ins for a few weeks
          </TextLink>
          .
        </p>
        <p>
          <strong>Who can see it.</strong> You, the people you share a project with, and Google as
          the host. Projects are not end-to-end encrypted, and the maintainer has administrator
          access to the database, so do not save passwords, keys or other secrets in a project.
        </p>
      </Clause>

      <Clause title="Copies, corrections and deletion" id="delete">
        <Bullets>
          <li>
            <strong>Get a copy:</strong> <TextLink href="/projects/">Projects</TextLink>, Export
            all.
          </li>
          <li>
            <strong>Correct it:</strong> edit the project, or change your name, email address and
            password under Account in the menu at the top right.
          </li>
          <li>
            <strong>Delete a project:</strong> it leaves your account as well, and the people you
            shared it with lose it.
          </li>
          <li>
            <strong>Delete the account:</strong> menu at the top right, Account, Delete account.
            That removes your projects, your shares, the entry for your email address and your
            sign-in. The note of your address in this browser goes too, and so do the projects here
            unless you choose to keep them. Google says that deleted data can stay in its backups
            for up to 180 days. If you only ever sign in with Google, do this on the website,
            because the desktop app cannot confirm that it is you.
          </li>
        </Bullets>
        <p>
          An account stays until you delete it. Copies that other people exported are theirs, and
          deleting your account does not reach them.
        </p>
      </Clause>

      <Clause title="Your rights" id="rights">
        <p>
          Canada&apos;s federal privacy law for the private sector, PIPEDA, covers commercial
          activity. This project is not run for profit, so that law may not apply to it. It aims to
          follow the principles of that law anyway: collect little, say why, use it for nothing
          else, protect it, and let you see and delete it. You can do all of the above wherever you
          live.
        </p>
        <p>
          If the data protection law of the European Union or the United Kingdom covers you: account
          data is processed to give you the account you asked for, and hosting and page counts
          because the project has a legitimate interest in keeping the site running and knowing
          which pages are used.
        </p>
        <p>
          If a breach creates a real risk of significant harm to you, you will be told as soon as
          feasible, and the regulator will be told where the law requires it. You can also complain
          to a regulator, such as the{" "}
          <TextLink href="https://www.priv.gc.ca/en/report-a-concern/">
            Privacy Commissioner of Canada
          </TextLink>{" "}
          or the data protection authority where you live.
        </p>
      </Clause>

      <ContactClause />

      <Clause title="Every service the tools ask" id="services">
        <p>
          These are all the outside services built into the tools, and what each one receives
          besides your IP address. An automated test looks through the source code for any service
          that is missing from this list.
        </p>
        <ul className="divide-y">
          {SERVICES.map((service) => (
            <ServiceRow
              key={service.host}
              {...service}
              name={<TextLink href={service.home}>{service.name}</TextLink>}
            />
          ))}
          {VARIABLE_HOSTS.map((service) => (
            <ServiceRow key={service.name} {...service} />
          ))}
        </ul>
        <p>
          Blocklists and some address data are asked through the DNS services above, which pass the
          question on. Their names are under <TextLink href="/legal/credits/#dns">credits</TextLink>
          .
        </p>
        <p>
          In the desktop app, tests that run from your computer connect to the host you name
          directly. <ToolLink slug="dns-tools" /> can also ask your own resolver, Quad9, OpenDNS,
          AdGuard or a server you name, and its trace asks the root servers and each name server
          after them. <ToolLink slug="blocklist-check" /> can ask your own resolver, and{" "}
          <ToolLink slug="my-connection" /> traces the first steps to Cloudflare&apos;s 1.1.1.1.{" "}
          <ToolLink slug="lookup" /> and <ToolLink slug="whois-lookup" /> can ask IANA&apos;s WHOIS
          server, then the registry and registrar it leads to. A traceroute asks Team Cymru, through
          your DNS server, which network each public router belongs to.
        </p>
        <p>
          Signing in also contacts Google: the sign-in script and window, the services that hold
          accounts and projects, and the address of your Google picture if you have one.
        </p>
      </Clause>
    </LegalPage>
  )
}
