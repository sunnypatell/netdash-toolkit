"use client"

import { useEffect, useMemo, useState } from "react"
import { Entity } from "@/components/net/entity"
import { Section } from "@/components/net/section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SaveReport } from "@/components/ui/save-report"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toCsv } from "@/lib/csv"
import { needsCheck, type HostCheck, type HostState } from "@/lib/net/providers/subdomain-dns"
import { sourceById, type Subdomain } from "@/lib/net/providers/subdomains"
import type { Checks } from "./use-host-checks"

const PAGE = 50
const CHECK_LIMIT = 1000

const STATE: Record<
  HostState,
  { label: string; variant: "success" | "secondary" | "warning" | "outline" }
> = {
  resolves: { label: "Resolves", variant: "success" },
  "catch-all": { label: "Wildcard answer", variant: "secondary" },
  untested: { label: "May be a wildcard", variant: "secondary" },
  "no-address": { label: "No address", variant: "outline" },
  missing: { label: "Not in DNS", variant: "outline" },
  dangling: { label: "Broken alias", variant: "warning" },
  unknown: { label: "Could not check", variant: "outline" },
}

const SHOW = {
  all: "All names",
  live: "Resolving",
  wild: "Wildcard answers",
  dead: "Not resolving",
  look: "Worth checking",
} as const
type Show = keyof typeof SHOW

const SORT = { name: "Name", seen: "Last seen" } as const
type Sort = keyof typeof SORT

function matches(show: Show, check: HostCheck | undefined): boolean {
  if (show === "all") return true
  if (!check) return false
  if (show === "live") return check.state === "resolves" || check.state === "untested"
  if (show === "wild") return check.state === "catch-all"
  if (show === "look") return Boolean(check.worthChecking)
  return check.state === "missing" || check.state === "no-address" || check.state === "dangling"
}

const HEADERS = [
  "name",
  "wildcard_seen",
  "state",
  "addresses",
  "alias",
  "worth_checking",
  "last_seen",
  "sources",
]

const toRow = (row: Subdomain, check: HostCheck | undefined) => [
  row.name,
  row.wildcard ? "yes" : "no",
  check ? STATE[check.state].label : "Not checked",
  check?.addresses.join(" "),
  check?.cname,
  check?.worthChecking,
  row.lastSeen,
  row.sources.map((id) => sourceById(id).label).join("; "),
]

export function NamesTable({
  domain,
  answer,
  busy,
  names,
  checks,
  checkingAll,
  onCheckPage,
  onCheckAll,
  onStop,
}: {
  domain: string
  // what the page says about these names
  answer: string
  busy: boolean
  names: readonly Subdomain[]
  checks: Checks
  checkingAll: boolean
  onCheckPage: (names: readonly string[]) => void
  onCheckAll: (names: readonly string[]) => void
  onStop: () => void
}) {
  const [text, setText] = useState("")
  const [show, setShow] = useState<Show>("all")
  const [sort, setSort] = useState<Sort>("name")
  const [page, setPage] = useState(0)

  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase()
    const kept = names.filter(
      (row) =>
        matches(show, checks.get(row.name)) &&
        (!needle ||
          row.name.includes(needle) ||
          checks.get(row.name)?.cname?.includes(needle) ||
          checks.get(row.name)?.addresses.some((address) => address.startsWith(needle)))
    )
    return sort === "name"
      ? kept
      : kept.sort((a, b) => (b.lastSeen ?? "").localeCompare(a.lastSeen ?? ""))
  }, [names, checks, text, show, sort])

  const pages = Math.max(1, Math.ceil(rows.length / PAGE))
  const current = Math.min(page, pages - 1)
  const visible = rows.slice(current * PAGE, (current + 1) * PAGE)
  const visibleKey = visible.map((row) => row.name).join(" ")

  // typing in the filter moves rows on every key, so dns waits for it to settle
  useEffect(() => {
    if (!visibleKey) return
    const timer = setTimeout(() => onCheckPage(visibleKey.split(" ")), 250)
    return () => clearTimeout(timer)
  }, [visibleKey, onCheckPage])

  const unchecked = names.filter((row) => needsCheck(checks.get(row.name)))
  // a resolver that did not answer is worth asking again
  const unread = unchecked.filter((row) => checks.has(row.name)).length
  const batch = unchecked.slice(0, CHECK_LIMIT)
  const first = current * PAGE + 1
  const toTable = () =>
    toCsv(
      HEADERS,
      rows.map((row) => toRow(row, checks.get(row.name)))
    )

  return (
    <Section
      title="Names"
      aside={
        <div className="flex flex-wrap gap-2">
          <ExportMenu
            name={`subdomains-${domain}`}
            formats={[
              csvFormat(toTable),
              {
                label: "TXT, names only",
                extension: "txt",
                mime: "text/plain",
                build: () => rows.map((row) => row.name).join("\n") + "\n",
              },
              jsonFormat(() =>
                rows.map((row) => ({ ...row, check: checks.get(row.name) ?? null }))
              ),
            ]}
          />
          <SaveReport
            name={domain}
            summary={answer}
            text={() =>
              rows.length < names.length
                ? `Filtered to ${rows.length.toLocaleString("en")} of ${names.length.toLocaleString("en")} names.`
                : ""
            }
            table={toTable}
            query={{ domain }}
            disabled={busy}
          />
        </div>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Filter" className="w-full sm:w-72">
          {(control) => (
            <Input
              {...control}
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                setPage(0)
              }}
              placeholder="Name, alias or address"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Field label="Show">
          {(control) => (
            <Select
              value={show}
              onValueChange={(value) => {
                setShow(value as Show)
                setPage(0)
              }}
            >
              <SelectTrigger {...control} className="h-10 w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(SHOW).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Sort by">
          {(control) => (
            <Select
              value={sort}
              onValueChange={(value) => {
                setSort(value as Sort)
                setPage(0)
              }}
            >
              <SelectTrigger {...control} className="h-10 w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(SORT).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      </div>

      {(names.length > PAGE ? unchecked.length : unread) > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <p className="text-muted-foreground">
            {unchecked.length.toLocaleString("en")}{" "}
            {unchecked.length === 1 ? "name still needs" : "names still need"} a DNS check
            {show !== "all" &&
              `, so ${unchecked.length === 1 ? "it" : "some"} may be missing from this view`}
            .
          </p>
          {checkingAll ? (
            <Button type="button" variant="outline" size="sm" onClick={onStop}>
              Stop checking
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onCheckAll(batch.map((row) => row.name))}
            >
              Check {batch.length < unchecked.length ? "the next" : "all"}{" "}
              {batch.length.toLocaleString("en")}
            </Button>
          )}
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>State</TableHead>
            <TableHead>Points to</TableHead>
            <TableHead>Last seen</TableHead>
            <TableHead>Sources</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} className="text-muted-foreground py-8 text-center">
                No name matches.
              </TableCell>
            </TableRow>
          )}
          {visible.map((row) => {
            const check = checks.get(row.name)
            return (
              <TableRow key={row.name}>
                <TableCell className="min-w-52 align-baseline whitespace-normal">
                  <Entity value={row.name} />
                  {row.wildcard && (
                    <span className="text-muted-foreground block text-xs">
                      Also seen as *.{row.name}
                    </span>
                  )}
                </TableCell>
                <TableCell className="align-baseline">
                  {check ? (
                    <Badge variant={STATE[check.state].variant}>{STATE[check.state].label}</Badge>
                  ) : (
                    <span className="text-muted-foreground">Not checked</span>
                  )}
                </TableCell>
                <TableCell className="min-w-56 align-baseline whitespace-normal">
                  {check?.cname && (
                    <span className="text-muted-foreground block font-mono text-xs break-all">
                      {check.cname}
                    </span>
                  )}
                  {check?.addresses.slice(0, 2).map((address) => (
                    <Entity key={address} value={address} className="mr-3 text-xs" />
                  ))}
                  {check && check.addresses.length > 2 && (
                    <span className="text-muted-foreground text-xs">
                      and {check.addresses.length - 2} more
                    </span>
                  )}
                  {check?.worthChecking && (
                    <span className="text-warning mt-1 block text-xs">
                      Worth checking: {check.worthChecking}.
                    </span>
                  )}
                </TableCell>
                <TableCell className="tabular text-muted-foreground align-baseline font-mono text-xs">
                  {row.lastSeen ?? ""}
                </TableCell>
                <TableCell className="text-muted-foreground align-baseline text-xs">
                  {row.sources.map((id) => sourceById(id).label).join(", ")}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

      <p className="text-muted-foreground text-xs text-pretty">
        Last seen is the day the name last showed up in DNS records, or the start of its newest
        certificate.
      </p>

      {pages > 1 && (
        <nav aria-label="Pages of names" className="flex flex-wrap items-center gap-3 text-sm">
          <Button
            type="button"
            variant="outline"
            className="h-10"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            Previous
          </Button>
          <span className="tabular">
            {first.toLocaleString("en")} to {(first + visible.length - 1).toLocaleString("en")} of{" "}
            {rows.length.toLocaleString("en")}
          </span>
          <Button
            type="button"
            variant="outline"
            className="h-10"
            disabled={current >= pages - 1}
            onClick={() => setPage(current + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </Section>
  )
}
