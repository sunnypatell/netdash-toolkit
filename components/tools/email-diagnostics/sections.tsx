"use client"

import { useState } from "react"
import Image from "next/image"
import { Entity } from "@/components/net/entity"
import { ProbeNote } from "@/components/net/probe-note"
import { Facts, Section, type Fact } from "@/components/net/section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { MxReport } from "@/lib/email/mx"
import { explainDmarcTag, type DmarcReport, type Policy } from "@/lib/email/dmarc"
import { sendsMail } from "@/lib/email/findings"
import type { DkimKey } from "@/lib/email/dkim"
import type { EmailReport } from "@/lib/email/report"
import type { SpfReport } from "@/lib/email/spf"
import { policyUrl } from "@/lib/email/transport"
import { LookupBudget } from "./lookup-budget"
import { Mark } from "./mark"
import { SpfTree } from "./spf-tree"

type Props = { report: EmailReport }

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="text-muted-foreground max-w-prose text-sm text-pretty">{children}</p>
)

function RecordLine({ text, label }: { text: string; label: string }) {
  return (
    <div className="bg-muted flex items-center gap-2 rounded-md pl-3">
      <code className="min-w-0 flex-1 py-2 font-mono text-xs wrap-anywhere">{text}</code>
      <CopyButton value={text} label={label} />
    </div>
  )
}

const POLICY_TEXT: Record<Policy, string> = {
  none: "None, deliver and report",
  quarantine: "Quarantine, put in spam",
  reject: "Reject",
}

function whereFrom({ domain, policyDomain, tag, record }: DmarcReport): React.ReactNode {
  if (!policyDomain || policyDomain === domain) return null
  return (
    <>
      {domain} has no record of its own, so receivers use{" "}
      {tag === "p" ? "the policy" : `the ${tag} tag`} of <Entity value={policyDomain} />
      {record?.psd === "y" ? ", the public suffix above it" : ""}.
    </>
  )
}

const STEP_TEXT = {
  found: "record found",
  none: "nothing there",
  multiple: "more than one record, ignored",
  unusable: "broken record, ignored",
  failed: "no answer",
}

export function DmarcSection({ report: { dmarc } }: Props) {
  const { record } = dmarc
  const reports = record?.rua.map((entry) => entry.address).join(", ")
  const facts: Fact[] = [
    { label: "This domain", value: dmarc.policy ? POLICY_TEXT[dmarc.policy] : "No policy" },
    {
      label: "Names under it",
      value: dmarc.subdomains ? POLICY_TEXT[dmarc.subdomains] : "No policy",
    },
    {
      label: "Names that do not exist",
      value: dmarc.nonexistent ? POLICY_TEXT[dmarc.nonexistent] : "No policy",
    },
    { label: "Reports go to", value: reports || "Nobody" },
  ]
  return (
    <Section title="DMARC" id="dmarc" className="scroll-mt-20">
      {record ? (
        <>
          <Facts items={facts} />
          {whereFrom(dmarc) && <Empty>{whereFrom(dmarc)}</Empty>}
          <RecordLine text={record.raw} label="DMARC record" />
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tag</TableHead>
                <TableHead>What it tells receivers</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {record.tags.map((tag, index) => (
                <TableRow key={`${tag.name}-${index}`}>
                  <TableCell className="max-w-56 min-w-36 align-top font-mono text-xs wrap-anywhere whitespace-normal">
                    {tag.name}={tag.value}
                  </TableCell>
                  <TableCell className="text-muted-foreground min-w-44 whitespace-normal">
                    {explainDmarcTag(tag)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      ) : (
        <Empty>{dmarc.failed ? "The lookup did not answer." : "No usable record was found."}</Empty>
      )}
      <details className="text-sm">
        <summary className="text-muted-foreground focus-visible:ring-ring w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2">
          Where receivers look, in order
        </summary>
        <ol className="mt-2 ml-5 list-decimal space-y-1">
          {dmarc.steps.map((step) => (
            <li key={step.domain}>
              <span className="font-mono text-xs break-all">_dmarc.{step.domain}</span>
              <span className="text-muted-foreground">, {STEP_TEXT[step.state]}</span>
            </li>
          ))}
        </ol>
      </details>
    </Section>
  )
}

function allowedText({ open, openOver, ipv4Count, uncounted, unanswered }: SpfReport): string {
  if (open && !openOver) return "Allows every address"
  if (openOver === "IPv4") return "Allows every IPv4 address"
  const known = `${uncounted ? "at least " : ""}${ipv4Count.toLocaleString("en-US")} IPv4 address${ipv4Count === 1 ? "" : "es"}`
  if (openOver) return `Allows every IPv6 address and ${known}`
  if (ipv4Count > 0 || !uncounted) return `Allows ${known}`
  return unanswered.length > 0
    ? "The allowed servers could not be read"
    : "Which servers it allows depends on who is sending"
}

export function SpfSection({ report: { spf } }: Props) {
  return (
    <Section title="SPF" id="spf" className="scroll-mt-20">
      {spf.records.length > 0 ? (
        <>
          {spf.root.state === "ok" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <LookupBudget used={spf.lookups} atLeast={spf.atLeast} />
                <p className="tabular text-muted-foreground text-sm">{allowedText(spf)}</p>
              </div>
              <SpfTree node={spf.root} />
            </>
          ) : (
            <Empty>Only one SPF record is allowed, so receivers use none of these.</Empty>
          )}
          {spf.records.map((record, index) => (
            <RecordLine
              key={record}
              text={record}
              label={index === 0 ? "SPF record" : `SPF record ${index + 1}`}
            />
          ))}
        </>
      ) : (
        <Empty>
          {spf.state === "failed" ? "The lookup did not answer." : "No SPF record was found."}
        </Empty>
      )}
    </Section>
  )
}

const KEY_NAMES: Record<string, string> = { rsa: "RSA", ed25519: "Ed25519" }

function keyText({ type, bits, revoked }: DkimKey): string {
  if (revoked) return "Revoked"
  const name = KEY_NAMES[type] ?? type
  return type === "rsa" ? `${name} ${bits ?? "unreadable"}` : name
}

function noKeysText(report: EmailReport): string {
  const { domain, dkim } = report
  const { wildcard, hidden, tried, unanswered } = dkim
  // a wildcard does not reach a name that has a record of its own (rfc 4592)
  if (wildcard?.revoked) {
    return `A wildcard revokes every selector that has no record of its own${sendsMail(report) ? "" : ", which is how a domain says it signs no mail"}.`
  }
  if (wildcard)
    return "A wildcard publishes the same key under every selector without its own record."
  if (hidden === "no")
    return `No name exists under _domainkey.${domain}, so there are no keys at all.`
  if (unanswered.length === tried) return "None of the lookups answered, so nothing is known."
  const answered =
    unanswered.length > 0
      ? "None of the selectors that answered"
      : "None of the selectors tried here"
  const silent = unanswered.length > 0 ? `, and ${unanswered.length} did not answer` : ""
  return `${hidden === "yes" ? `Names exist under _domainkey.${domain}. ` : ""}${answered} holds a key${silent}.`
}

export function DkimSection({ report }: Props) {
  const { dkim, domain } = report
  const { keys, tried } = dkim
  return (
    <Section title="DKIM" id="dkim" aside={`${tried} selectors tried`} className="scroll-mt-20">
      {keys.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Selector</TableHead>
              <TableHead>Key</TableHead>
              <TableHead>Hosted at</TableHead>
              <TableHead>
                <span className="sr-only">Copy</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.map((key) => (
              <TableRow key={key.selector}>
                <TableCell className="font-mono text-xs">{key.selector}</TableCell>
                <TableCell>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {keyText(key)}
                    {key.testing && <Badge variant="warning">testing</Badge>}
                    {key.others.length > 0 && (
                      <Badge variant="warning">{key.others.length + 1} records</Badge>
                    )}
                  </span>
                </TableCell>
                <TableCell className="min-w-40 text-xs whitespace-normal">
                  {key.alias ? (
                    <Entity value={key.alias} />
                  ) : (
                    <span className="text-muted-foreground">{domain}</span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <CopyButton value={key.record} label={`DKIM key ${key.selector}`} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {keys.length === 0 && <Empty>{noKeysText(report)}</Empty>}
    </Section>
  )
}

const MX_EMPTY = {
  ok: "",
  none: "No MX record.",
  null: "A null MX says that this domain takes no mail.",
  failed: "The lookup did not answer.",
  "no-domain": "The domain does not exist.",
}

const HOST_STATE = {
  ok: "",
  missing: "Does not exist",
  "no-address": "No address",
  literal: "Not a name",
  private: "No public address",
  failed: "No answer",
}

function fallbackText({ fallback }: MxReport): string {
  if (fallback?.length === 0) return " The domain has no address either, so it takes no mail."
  return ` Senders fall back to the address of the domain itself${fallback ? "" : ", which could not be read"}.`
}

export function MxSection({ report: { mx } }: Props) {
  return (
    <Section title="MX" id="mx" className="scroll-mt-20">
      {mx.hosts.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16 text-right">Order</TableHead>
              <TableHead>Server</TableHead>
              <TableHead className="hidden sm:table-cell">Run by</TableHead>
              <TableHead>Addresses</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {mx.hosts.map((host) => (
              <TableRow key={`${host.preference}-${host.host}`}>
                <TableCell className="tabular text-right align-top font-mono">
                  {host.preference}
                </TableCell>
                <TableCell className="min-w-36 align-top text-xs whitespace-normal">
                  <Entity value={host.host} />
                  {host.provider && (
                    <span className="text-muted-foreground block sm:hidden">{host.provider}</span>
                  )}
                </TableCell>
                <TableCell className="hidden align-top sm:table-cell">
                  {host.provider ?? ""}
                </TableCell>
                <TableCell className="align-top text-xs">
                  {host.state !== "ok" && (
                    <span className="flex items-center gap-1.5 text-sm">
                      <Mark severity={host.state === "failed" ? "unknown" : "broken"} />
                      {HOST_STATE[host.state]}
                    </span>
                  )}
                  {host.addresses.slice(0, 4).map((address) => (
                    <Entity key={address} value={address} className="block" />
                  ))}
                  {host.addresses.length > 4 && (
                    <span className="text-muted-foreground">
                      and {host.addresses.length - 4} more
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Empty>
          {MX_EMPTY[mx.state]}
          {mx.state === "none" && fallbackText(mx)}
        </Empty>
      )}
    </Section>
  )
}

const days = (seconds: number) => {
  const count = Math.round(seconds / 86_400)
  return count < 1 ? `${seconds} seconds` : `${count} day${count === 1 ? "" : "s"}`
}

const DANE_STATE = {
  active: "Proven by DNSSEC",
  unsigned: "Unsigned, ignored by senders",
  unusable: "Usage 0 and 1 do not count for mail",
  none: "No TLSA record",
  failed: "No answer",
}

export function TransportSection({ report }: Props) {
  const { domain, mtaSts, tlsReporting, dane } = report
  const { policy } = mtaSts
  const measured = policy && "measurementId" in policy ? policy.measurementId : undefined
  const facts: Fact[] =
    policy?.state === "found"
      ? [
          { label: "Mode", value: policy.policy.mode ?? "Not set" },
          { label: "Allowed servers", value: policy.policy.mx.join(", ") || "None", mono: true },
          {
            label: "Remembered for",
            value: policy.policy.maxAge === null ? "Not set" : days(policy.policy.maxAge),
          },
          { label: "Version id", value: mtaSts.id ?? "None", mono: true },
        ]
      : []
  return (
    <Section title="Encrypted delivery" className="scroll-mt-20">
      <div className="space-y-6">
        <div id="mta-sts" className="scroll-mt-20 space-y-2">
          <h3 className="text-sm font-semibold">MTA-STS</h3>
          {facts.length > 0 && <Facts items={facts} />}
          {mtaSts.state === "none" && (
            <Empty>
              Not set up, so senders deliver without encryption when it seems unavailable.
            </Empty>
          )}
          {mtaSts.state === "failed" && <Empty>The lookup did not answer.</Empty>}
          {mtaSts.record && facts.length === 0 && (
            <RecordLine text={mtaSts.record} label="MTA-STS record" />
          )}
          {policy?.state === "pending" && (
            <p className="text-muted-foreground text-sm" role="status">
              Reading {policyUrl(domain)} from a public probe.
            </p>
          )}
          {policy?.state === "broken" && <Empty>{policy.reason}.</Empty>}
          {policy?.state === "failed" && <Empty>The policy file could not be read.</Empty>}
          {measured && <ProbeNote measurementId={measured} />}
        </div>
        <div id="tls-rpt" className="scroll-mt-20 space-y-2">
          <h3 className="text-sm font-semibold">TLS reports</h3>
          {tlsReporting.record ? (
            <RecordLine text={tlsReporting.record} label="TLS report record" />
          ) : (
            <Empty>
              {tlsReporting.state === "failed" ? "The lookup did not answer." : "Not set up."}
            </Empty>
          )}
        </div>
        <div id="dane" className="scroll-mt-20 space-y-2">
          <h3 className="text-sm font-semibold">DANE</h3>
          {dane.length > 0 ? (
            <ul className="divide-y text-sm">
              {dane.map((host) => (
                <li
                  key={host.host}
                  className="grid gap-x-4 py-2 first:pt-0 sm:grid-cols-[minmax(0,18rem)_1fr]"
                >
                  <Entity value={host.host} className="text-xs" />
                  <span className="min-w-0">
                    <span className="text-muted-foreground">{DANE_STATE[host.state]}</span>
                    {host.records.map((record) => (
                      <code key={record} className="block font-mono text-xs wrap-anywhere">
                        {record}
                      </code>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              {report.mx.hosts.length > 0
                ? "None of the mail servers is a name that exists, so there is nothing to check."
                : "There is no mail server to check."}
            </Empty>
          )}
        </div>
      </div>
    </Section>
  )
}

export function BimiSection({ report: { bimi } }: Props) {
  const [shown, setShown] = useState<string | null>(null)
  const [broken, setBroken] = useState(false)
  const host = bimi.logo ? safeHost(bimi.logo) : null
  return (
    <Section title="BIMI" id="bimi" className="scroll-mt-20">
      {bimi.record ? (
        <div className="flex flex-wrap items-start gap-4">
          {bimi.logo && host && shown === bimi.logo && !broken && (
            <Image
              src={bimi.logo}
              alt={`Logo published by ${bimi.domain}`}
              width={96}
              height={96}
              unoptimized
              referrerPolicy="no-referrer"
              onError={() => setBroken(true)}
              className="bg-background size-24 rounded-lg border object-contain"
            />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <RecordLine text={bimi.record} label="BIMI record" />
            {bimi.logo && host && shown !== bimi.logo && (
              <p className="text-muted-foreground flex flex-wrap items-center gap-3 text-sm">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setBroken(false)
                    setShown(bimi.logo)
                  }}
                >
                  Show the logo
                </Button>
                Your browser loads it from {host}.
              </p>
            )}
            {broken && <Empty>{host} did not send an image.</Empty>}
            {bimi.certificate && (
              <p className="text-muted-foreground text-sm break-all">
                Certificate:{" "}
                {/* the record is someone else's text, so only a real https address becomes a link */}
                {safeHost(bimi.certificate) ? (
                  <a
                    href={bimi.certificate}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {bimi.certificate}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : (
                  bimi.certificate
                )}
              </p>
            )}
          </div>
        </div>
      ) : (
        <Empty>
          {bimi.state === "failed"
            ? "The lookup did not answer."
            : "Not set up. BIMI shows a logo next to mail, and it protects nothing by itself."}
        </Empty>
      )}
    </Section>
  )
}

function safeHost(url: string): string | null {
  try {
    const { protocol, host } = new URL(url)
    return protocol === "https:" ? host : null
  } catch {
    return null
  }
}
