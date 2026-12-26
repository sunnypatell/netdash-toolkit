"use client"

import { useEffect, useState } from "react"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import { toCsv } from "@/lib/csv"
import { formatPrefix } from "@/lib/oui/describe"
import { countryName, searchVendors, type VendorMatch } from "@/lib/oui/lookup"
import { searchUses } from "@/lib/oui/special"

const PAGE = 25
const PREFIXES = 24
const SETTLE_MS = 300

interface Found {
  name: string
  matches: VendorMatch[]
  error: unknown
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

export function VendorSearch({ name }: { name: string }) {
  const [found, setFound] = useState<Found | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [limit, setLimit] = useState(PAGE)

  useEffect(() => {
    let stale = false
    const answer = (matches: VendorMatch[], error: unknown = null) => {
      if (stale) return
      setFound({ name, matches, error })
      setLimit(PAGE)
    }
    // the first search downloads the whole registry, so it waits for the typing to stop
    const timer = setTimeout(() => {
      searchVendors(name).then(answer, (error: unknown) => answer([], error))
    }, SETTLE_MS)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [name, attempt])

  const uses = searchUses(name)
  if (!found) return <LoadingRows label="Fetching the registry" />
  if (found.error) {
    return <RunError error={found.error} onRetry={() => setAttempt((n) => n + 1)} />
  }

  const { matches } = found
  const prefixes = matches.reduce((sum, match) => sum + match.prefixes.length, 0)
  const sentence =
    matches.length > 0
      ? `${plural(prefixes, "prefix", "prefixes")} belong to ${plural(matches.length, "registered name")} matching "${found.name}".`
      : uses.length > 0
        ? `No company is registered as "${found.name}", but ${plural(uses.length, "prefix is", "prefixes are")} known by that name.`
        : `No registered name matches "${found.name}".`

  return (
    <div className="space-y-8" aria-busy={found.name !== name}>
      <div className="space-y-1">
        <Answer spoken={sentence}>{sentence}</Answer>
        {matches.length > 1 && (
          <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
            Companies register under several spellings and through the makers they buy from, so a
            device can carry a name you do not expect.
          </p>
        )}
        {matches.length === 0 && uses.length === 0 && (
          <p className="text-muted-foreground text-sm">
            Try one word of the company name, such as tp-link or hewlett.
          </p>
        )}
      </div>

      {matches.length > 0 && (
        <Section
          title="Registered names"
          aside={
            <div className="flex flex-wrap gap-2">
              <ExportMenu
                name="vendor-prefixes"
                formats={[csvFormat(() => matchesToCsv(matches))]}
              />
              <SaveReport
                name={found.name}
                summary={sentence}
                table={() => matchesToCsv(matches)}
              />
            </div>
          }
        >
          <ul className="divide-y">
            {matches.slice(0, limit).map((match) => (
              <Match key={`${match.name} ${match.country}`} match={match} />
            ))}
          </ul>
          {matches.length > limit && (
            <Button type="button" variant="outline" onClick={() => setLimit((n) => n + 100)}>
              Show more of {matches.length.toLocaleString("en-US")}
            </Button>
          )}
        </Section>
      )}

      {uses.length > 0 && (
        <Section title="Prefixes with a known use">
          <ul className="divide-y">
            {uses.map((use) => (
              <li key={use.prefix} className="flex flex-wrap items-baseline gap-x-4 py-2 text-sm">
                <span className="w-40 shrink-0 font-mono">{formatPrefix(use.prefix)}</span>
                <span className="min-w-0">{use.what}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}

function Match({ match }: { match: VendorMatch }) {
  const [all, setAll] = useState(false)
  const shown = all ? match.prefixes : match.prefixes.slice(0, PREFIXES)
  const country = countryName(match.country)
  return (
    <li className="space-y-1.5 py-3">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm">
          <span className="font-medium">{match.name}</span>
          <span className="text-muted-foreground">
            {country && `, ${country}`}, {plural(match.prefixes.length, "prefix", "prefixes")}
          </span>
        </p>
        <CopyButton
          value={match.prefixes.map(formatPrefix).join("\n")}
          label={`prefixes of ${match.name}`}
        />
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-sm">
        {shown.map((prefix) => (
          <span key={prefix}>{formatPrefix(prefix)}</span>
        ))}
      </p>
      {match.prefixes.length > shown.length && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setAll(true)}>
          Show all {match.prefixes.length.toLocaleString("en-US")}
          <span className="sr-only"> prefixes of {match.name}</span>
        </Button>
      )}
    </li>
  )
}

const matchesToCsv = (matches: readonly VendorMatch[]) =>
  toCsv(
    ["Vendor", "Country", "Prefix", "Bits"],
    matches.flatMap(({ name, country, prefixes }) =>
      prefixes.map((prefix) => [name, country, formatPrefix(prefix), prefix.length * 4])
    )
  )
