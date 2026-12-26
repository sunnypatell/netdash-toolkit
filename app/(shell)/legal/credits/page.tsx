import type { ReactNode } from "react"
import { ZONES } from "@/lib/net/dnsbl"
import { SERVICES, type Service } from "@/lib/net/services"
import { REPO_URL, pageMetadata } from "@/lib/site"
import { Bullets, Clause, LegalPage, Terms, TextLink, legalPage } from "../document"

const PATH = "/legal/credits/"

export const metadata = pageMetadata({
  title: legalPage(PATH).title,
  description:
    "The services, data, fonts and open source software behind NetDash Toolkit, with the licences and notices they ask for.",
  path: PATH,
})

// two hosts of one operator are one credit
const services = SERVICES.filter(
  (service, index) => SERVICES.findIndex(({ home }) => home === service.home) === index
)
const credited = services.filter((service) => service.credit)
const others = services.filter((service) => !service.credit)

const sentence = (text: string) =>
  text[0].toUpperCase() + text.slice(1) + (/[.?!]$/.test(text) ? "" : ".")

// a credit that only repeats the name adds nothing
const creditRow = ({ name, purpose, credit = "", home }: Service) =>
  [
    name,
    [purpose, ...(name.includes(credit) ? [] : [credit])].map(sentence).join(" "),
    home,
  ] as const

const NOTICES: [string, ReactNode][] = [
  [
    "GeoLite",
    <>
      This product includes GeoLite Data created by MaxMind, available from{" "}
      <TextLink href="https://www.maxmind.com">https://www.maxmind.com</TextLink>.
    </>,
  ],
  [
    "CVE",
    <>
      Copyright © 1999-2026, The MITRE Corporation. MITRE hereby grants you a perpetual, worldwide,
      non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare
      derivative works of, publicly display, publicly perform, sublicense, and distribute Common
      Vulnerabilities and Exposures (CVE™). Any copy you make for such purposes is authorized
      provided that you reproduce MITRE&apos;s copyright designation and this license in any such
      copy. <TextLink href="https://www.cve.org/Legal/TermsOfUse">CVE terms of use</TextLink>
    </>,
  ],
  [
    "CWE",
    <>
      Copyright © 2006-2026, The MITRE Corporation. The MITRE Corporation hereby grants you a
      non-exclusive, royalty-free license to use CWE for research, development, and commercial
      purposes. Any copy you make for such purposes is authorized on the condition that you
      reproduce MITRE&apos;s copyright designation and this license in any such copy.{" "}
      <TextLink href="https://cwe.mitre.org/about/termsofuse.html">CWE terms of use</TextLink>
    </>,
  ],
  [
    "EPSS",
    <>
      See EPSS at <TextLink href="https://www.first.org/epss">https://www.first.org/epss</TextLink>.
    </>,
  ],
  [
    "Exploited vulnerabilities",
    <>
      The Known Exploited Vulnerabilities catalogue from CISA, dedicated to the public domain under{" "}
      <TextLink href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</TextLink>. CISA
      does not endorse this project.
    </>,
  ],
  [
    "DShield",
    <>
      Data from the SANS Internet Storm Center, under{" "}
      <TextLink href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</TextLink>
      . Do not resell it.
    </>,
  ],
  [
    "StopForumSpam",
    <>
      Spam reports from <TextLink href="https://www.stopforumspam.com">StopForumSpam</TextLink>,
      under <TextLink href="https://www.stopforumspam.com/license">its own licence</TextLink>, which
      is based on CC BY-NC-ND 3.0. Do not resell them.
    </>,
  ],
  [
    "Tranco",
    <>
      The ranking combines Cisco Umbrella, Majestic (
      <TextLink href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</TextLink>), Farsight,
      the Chrome User Experience Report (
      <TextLink href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</TextLink>) and
      Cloudflare Radar (
      <TextLink href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</TextLink>).
    </>,
  ],
]

const SHIPPED: [string, ReactNode][] = [
  [
    "Port numbers, top-level domains and registry servers",
    <>
      <TextLink href="https://www.iana.org/protocols">IANA registries</TextLink>, dedicated to the
      public domain under{" "}
      <TextLink href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</TextLink>.
    </>,
  ],
  [
    "Where a domain name ends",
    <>
      The part of the <TextLink href="https://publicsuffix.org/list/">Public Suffix List</TextLink>{" "}
      that covers registries, in a shorter form, under the{" "}
      <TextLink href="https://www.mozilla.org/MPL/2.0/">Mozilla Public License 2.0</TextLink>. The
      file is{" "}
      <TextLink href={`${REPO_URL}/blob/main/lib/net/rdap/suffixes.json`}>
        in the source code
      </TextLink>
      .
    </>,
  ],
  [
    "Hardware address makers",
    <>
      Public listings of the{" "}
      <TextLink href="https://standards.ieee.org/products-programs/regauth/">
        IEEE Registration Authority
      </TextLink>
      .
    </>,
  ],
  [
    "Passphrase words",
    <>
      The{" "}
      <TextLink href="https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases">
        EFF large wordlist
      </TextLink>{" "}
      by Joseph Bonneau, 2016, under{" "}
      <TextLink href="https://creativecommons.org/licenses/by/3.0/us/">CC BY 3.0 US</TextLink>.
    </>,
  ],
  [
    "World map",
    <>
      <TextLink href="https://www.naturalearthdata.com">Natural Earth</TextLink>, public domain.
    </>,
  ],
  [
    "Fonts",
    <>
      Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono, from the{" "}
      <TextLink href="https://www.brailleinstitute.org/freefont/">Braille Institute</TextLink>.
      Copyright 2020-2024 The Atkinson Hyperlegible Next Project Authors (
      <TextLink href="https://github.com/googlefonts/atkinson-hyperlegible-next">
        https://github.com/googlefonts/atkinson-hyperlegible-next
      </TextLink>
      ), under the <TextLink href="https://openfontlicense.org">SIL Open Font License 1.1</TextLink>
      .
    </>,
  ],
]

export default function CreditsPage() {
  return (
    <LegalPage
      path={PATH}
      lead="Almost everything the tools show comes from the work of others, most of it given away for free. This page names them and passes on the notices they ask for."
    >
      <Clause title="Services the tools ask" id="services">
        <Terms items={credited.map(creditRow)} />
        <p>Thanks also to:</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {others.map((service) => (
            <li key={service.host}>
              <TextLink href={service.home}>{service.name}</TextLink>
            </li>
          ))}
        </ul>
        <p>
          Some of them are free for non-commercial use only, among them Shodan InternetDB, SANS ISC
          DShield and StopForumSpam. Read their terms before you use their data in paid work. What
          each service receives is on the{" "}
          <TextLink href="/legal/privacy/#services">privacy page</TextLink>.
        </p>
      </Clause>

      <Clause title="Data asked over DNS" id="dns">
        <p>
          <TextLink href="https://www.team-cymru.com/ip-asn-mapping">Team Cymru</TextLink> maps
          addresses to networks, <TextLink href="https://abusix.com">Abusix</TextLink> supplies
          abuse contacts, and the <TextLink href="https://www.torproject.org">Tor Project</TextLink>{" "}
          lists exit nodes. The blocklists are:
        </p>
        <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {ZONES.map((zone) => (
            <li key={zone.zone} className="min-w-0">
              {zone.name}{" "}
              <span className="text-muted-foreground font-mono text-xs break-all">{zone.zone}</span>
            </li>
          ))}
        </ul>
        <p>
          Their operators decide what is listed and why. Several limit free use to low volumes or
          non-commercial use.
        </p>
      </Clause>

      <Clause title="Notices" id="notices">
        <Terms items={NOTICES} />
      </Clause>

      <Clause title="Data and fonts that ship with NetDash" id="data">
        <Terms items={SHIPPED} />
      </Clause>

      <Clause title="Software" id="software">
        <Bullets>
          <li>
            NetDash Toolkit is under the{" "}
            <TextLink href={`${REPO_URL}/blob/main/LICENSE`}>MIT License</TextLink>.
          </li>
          <li>
            It is built with Next.js, React, Radix UI, Tailwind CSS, Lucide icons, Electron,
            Firebase and other open source packages. Each keeps its own licence, and{" "}
            <TextLink href="/third-party-notices.txt">third-party-notices.txt</TextLink> has them
            all. The <TextLink href={`${REPO_URL}/releases/latest`}>latest release</TextLink> also
            has a full list of its parts (a CycloneDX SBOM).
          </li>
          <li>
            Ping, traceroute and similar tests on the website run on machines that volunteers lend
            to <TextLink href="https://globalping.io">Globalping</TextLink>.
          </li>
        </Bullets>
      </Clause>

      <Clause title="Names and logos" id="names">
        <p>
          Product names, company names and logos belong to their owners. They are used only to say
          which product or service is meant. None of the organizations on this page runs, sponsors
          or endorses NetDash Toolkit.
        </p>
      </Clause>
    </LegalPage>
  )
}
