"use client"

import { useMemo } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Combine } from "lucide-react"
import { CopyButton } from "@/components/ui/copy-button"
import { ResultCard } from "@/components/ui/result-card"
import { summarizePrefixList } from "@/lib/routing"

interface SummarizePanelProps {
  text: string
  onTextChange: (next: string) => void
}

const EXAMPLE = [
  "192.0.2.0/26",
  "192.0.2.64/26",
  "192.0.2.128/25",
  "198.51.100.0/25, 198.51.100.128/25",
  "203.0.113.16/28",
].join("\n")

export function SummarizePanel({ text, onTextChange }: SummarizePanelProps) {
  const result = useMemo(() => summarizePrefixList(text), [text])
  const hasInput = text.trim().length > 0
  const invalid = result.invalid.length > 0
  // one id per declaration line, so the static 3.3.1 scan can resolve each of them
  const errorIds = invalid ? " route-summary-error" : ""
  const warningIds = result.warnings.length > 0 ? " route-summary-warnings" : ""
  const describedBy = `route-summary-hint${errorIds}${warningIds}`

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Combine className="h-5 w-5" aria-hidden="true" />
            Summarise Prefixes
          </CardTitle>
          <CardDescription>
            The smallest set of IPv4 prefixes that covers exactly the addresses you list, no more
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="route-summary-input">Prefixes to summarise</Label>
            <Textarea
              id="route-summary-input"
              className="min-h-48 font-mono text-sm"
              placeholder={"192.0.2.0/25\n192.0.2.128/25"}
              spellCheck={false}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              aria-invalid={invalid}
              aria-describedby={describedBy}
            />
            <p id="route-summary-hint" className="text-muted-foreground text-xs">
              One per line or comma separated. A bare address counts as a /32.
            </p>
            {invalid && (
              <p id="route-summary-error" className="text-destructive text-sm">
                Skipped{" "}
                {result.invalid.map((entry) => `${entry.token} (${entry.reason})`).join("; ")}
              </p>
            )}
            {result.warnings.length > 0 && (
              <p id="route-summary-warnings" className="text-warning text-sm">
                {result.warnings.join(". ")}.
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => onTextChange(EXAMPLE)}>
            Load example
          </Button>
        </CardContent>
      </Card>

      {/* ResultCard owns the announcement; a wrapper here nests one live region in another */}
      <div className="space-y-4">
        <ResultCard
          title="Summary"
          emptyHint="Paste prefixes - the covering set appears here."
          data={
            hasInput
              ? [
                  { label: "Prefixes read", value: String(result.prefixes.length) },
                  { label: "Skipped", value: String(result.invalid.length), copyable: false },
                  {
                    label: "Covering prefixes",
                    value: String(result.summary.length),
                    highlight: true,
                  },
                  { label: "Addresses covered", value: result.addresses.toLocaleString("en-US") },
                ]
              : []
          }
        />

        {result.summary.length > 0 && (
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Covering Set</CardTitle>
                <CopyButton
                  value={result.summary.join("\n")}
                  label="covering prefixes, one per line"
                  variant="outline"
                />
              </div>
            </CardHeader>
            <CardContent>
              <ul className="bg-muted/50 space-y-1 rounded-lg p-3 font-mono text-sm">
                {result.summary.map((cidr) => (
                  <li key={cidr}>{cidr}</li>
                ))}
              </ul>
              <p className="text-muted-foreground mt-2 text-xs">
                Blocks that are not aligned siblings stay separate: merging them into one shorter
                prefix would also cover addresses you did not list.
              </p>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}

export default SummarizePanel
