import type { ReactNode } from "react"
import { pageMetadata } from "@/lib/site"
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

const PATH = "/legal/acceptable-use/"

export const metadata = pageMetadata({
  title: legalPage(PATH).title,
  description:
    "Which systems you may test with NetDash Toolkit, which tools send traffic to a target, and what the tools must not be used for.",
  path: PATH,
})

const CRIMINAL_CODE = "https://laws-lois.justice.gc.ca/eng/acts/C-46"

const KINDS = [
  ["Calculators and references", "Work in your browser and contact nobody."],
  [
    "Lookups",
    "Read public records: DNS, registries, certificate logs, vulnerability and abuse databases. They ask the service that holds the record. A DNS question can reach the name servers of the domain.",
  ],
  [
    "Tests from probes",
    "On the website, ping, traceroute, port, header, redirect and certificate checks run on volunteers' machines through Globalping, or on a similar outside service when that cannot do the job. They connect to the host you name.",
  ],
  [
    "Tests from your device",
    <>
      The site you enter in <ToolLink slug="network-tester" /> is opened by your own browser. The
      desktop app can also ping, trace and scan from your computer. In both cases the target sees
      your address.
    </>,
  ],
] satisfies [string, ReactNode][]

export default function AcceptableUsePage() {
  return (
    <LegalPage
      path={PATH}
      lead="NetDash Toolkit is made for running, fixing, defending and learning about networks. Most tools only calculate or read public records. A few send traffic to a system you name, and those need permission."
    >
      <Clause title="Get permission first" id="permission">
        <p>
          Run a test against a system only if you own it, run it, or have clear permission from
          someone who does. That an address is public, or that a port answers, is not permission.
          When it matters, get the permission in writing and stay inside what it covers.
        </p>
        <p>
          Checking once that a public website answers, or reading its public DNS records, is
          ordinary use. Port checks, scans and repeated tests against someone else&apos;s system are
          not.
        </p>
      </Clause>

      <Clause title="What each kind of tool contacts" id="kinds">
        <Terms items={KINDS} />
      </Clause>

      <Clause title="Tests from volunteer probes" id="probes">
        <p>
          Globalping&apos;s{" "}
          <TextLink href="https://globalping.io/terms/terms-of-use">terms of use</TextLink> apply to
          every test sent through it. They do not allow security testing, such as vulnerability
          scanning, that is likely to cause abuse complaints or to get the probes blocked. That
          holds even when the target has agreed, because its permission does not cover the
          volunteers. They also do not allow getting around their limits.
        </p>
        <p>
          Globalping treats what you test and the results as public, and may publish them. For a
          header, security or redirect check that is the full web address. Do not send passwords,
          tokens, private links or names that should stay secret. For a scan you have permission to
          run, use the desktop app on a network where you may do that.
        </p>
      </Clause>

      <Clause title="Do not use NetDash to" id="not-allowed">
        <Bullets>
          <li>get into a system or an account that is not yours, or get around its security</li>
          <li>overload, disrupt or change someone else&apos;s system or data</li>
          <li>intercept other people&apos;s communications</li>
          <li>prepare phishing, spam or fraud, for example with the lookalike domain tool</li>
          <li>harass, stalk or expose a person</li>
          <li>
            decide whether someone gets a job, a loan, insurance or a home: this data is not good
            enough for that
          </li>
          <li>run automated bulk queries that use up the free services behind the tools</li>
          <li>break any other law that applies to you</li>
        </Bullets>
      </Clause>

      <Clause title="What the law says" id="law">
        <p>
          In Canada, the Criminal Code makes it an offence to use a computer system fraudulently and
          without right (<TextLink href={`${CRIMINAL_CODE}/section-342.1.html`}>s. 342.1</TextLink>
          ), to make, have or share a tool designed mainly for that, without a lawful excuse and
          knowing it is meant for it (
          <TextLink href={`${CRIMINAL_CODE}/section-342.2.html`}>s. 342.2</TextLink>), to
          deliberately damage or block access to data (
          <TextLink href={`${CRIMINAL_CODE}/section-430.html`}>s. 430(1.1)</TextLink>), and to
          intercept private communications (
          <TextLink href={`${CRIMINAL_CODE}/section-184.html`}>s. 184</TextLink>). Most countries
          have similar laws, and the law where the target is can apply too. This is a summary and
          not legal advice.
        </p>
      </Clause>

      <Clause title="If a test reached your system" id="report">
        <p>
          NetDash has no server that sends tests, and it keeps no record of who ran one. A test from
          the website comes from a volunteer probe or another outside service, and a test from the
          desktop app comes from its user&apos;s own address. HTTP requests from Globalping name it
          in the user agent. Report those to{" "}
          <TextLink href="https://globalping.io">Globalping</TextLink>, and others to the network
          the traffic came from. <ToolLink slug="lookup" /> shows its abuse contact.
        </p>
      </Clause>

      <ContactClause />
    </LegalPage>
  )
}
