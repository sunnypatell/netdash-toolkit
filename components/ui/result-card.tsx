"use client"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Copy, Check } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { copyText } from "@/lib/clipboard"

interface ResultData {
  label: string
  value: string | number | boolean
  copyable?: boolean
  highlight?: boolean
  description?: string
}

interface ResultCardProps {
  title: string
  data?: ResultData[]
  results?: Record<string, string | number | boolean> // Legacy support
  badges?: Array<{ label: string; variant?: "default" | "secondary" | "destructive" | "outline" }>
  className?: string
  description?: string
  // same dashed empty hint every tool uses; callers that know the input name should say so
  emptyHint?: ReactNode
}

// synchronous calculators, so announcing every keystroke read the whole table
// four times while typing "1000". render stays immediate, only the speech waits.
function useSettledText(text: string, delayMs = 700): string {
  const [settled, setSettled] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setSettled(text), delayMs)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [text, delayMs])

  return settled
}

export function ResultCard({
  title,
  data,
  results,
  badges,
  className,
  description,
  emptyHint = "Enter a value - results appear here.",
}: ResultCardProps) {
  const [copiedField, setCopiedField] = useState<string | null>(null)

  const copyToClipboard = async (text: string, field: string) => {
    if (!(await copyText(text))) return
    setCopiedField(field)
    setTimeout(() => setCopiedField(null), 2000)
  }

  const formatLabel = (key: string): string => {
    return key
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, (str) => str.toUpperCase())
      .trim()
  }

  const formatValue = (value: string | number | boolean): string => {
    if (typeof value === "boolean") {
      return value ? "Yes" : "No"
    }
    return value.toString()
  }

  const displayData: ResultData[] = useMemo(() => {
    if (data) return data
    if (!results) return []
    // legacy record shape, mapped onto the data[] one
    return Object.entries(results).map(([key, value]) => ({
      label: formatLabel(key),
      value,
      copyable: true,
    }))
  }, [data, results])

  const summary = useMemo(
    () => displayData.map((item) => `${item.label}: ${formatValue(item.value)}`).join(". "),
    [displayData]
  )
  const announcement = useSettledText(summary)

  // one line per field, label first, the way an engineer pastes results into a ticket
  const copyable = displayData.filter((item) => item.copyable !== false)
  const allText = copyable.map((item) => `${item.label}: ${formatValue(item.value)}`).join("\n")

  return (
    <Card className={cn("", className)} role="region" aria-label={title}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <CardTitle>{title}</CardTitle>
            {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {badges && (
              // a roleless div cannot carry a name; group can
              <div role="group" aria-label="Result tags" className="flex flex-wrap gap-1">
                {badges.map((badge, index) => (
                  <Badge key={index} variant={badge.variant || "secondary"}>
                    {badge.label}
                  </Badge>
                ))}
              </div>
            )}
            {copyable.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => copyToClipboard(allText, "__all")}
                aria-label={copiedField === "__all" ? `${title} copied` : `Copy all of ${title}`}
              >
                {copiedField === "__all" ? (
                  <Check className="text-success" aria-hidden="true" />
                ) : (
                  <Copy aria-hidden="true" />
                )}
                Copy all
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      {/* the visible table is not live: it would re-read on every keystroke */}
      <span role="status" className="sr-only">
        {announcement}
      </span>
      <CardContent>
        {displayData.length > 0 ? (
          // a spec sheet, not a stack of boxes: label, value and copy on one row, about twice as dense
          <dl className="divide-border -my-1 divide-y">
            {displayData.map((item, index) => (
              // a dl group may hold only dt and dd, so the copy button lives inside the dd
              <div
                key={index}
                className={cn(
                  "grid grid-cols-1 gap-x-3 py-2 sm:grid-cols-[minmax(8rem,14rem)_1fr] sm:items-center",
                  // a 10% primary wash put primary text at 4.38:1; a rule marks the row without tinting what is on it
                  item.highlight && "border-l-primary -ml-3 border-l-2 pl-2.5"
                )}
              >
                <dt className="text-muted-foreground text-xs sm:text-sm">{item.label}</dt>
                <dd className="flex min-w-0 items-center justify-between gap-3">
                  <span
                    className={cn(
                      "min-w-0 font-mono text-[0.8125rem] leading-5 break-all",
                      item.highlight && "font-semibold"
                    )}
                  >
                    {formatValue(item.value)}
                    {item.description && (
                      <span className="text-muted-foreground mt-0.5 block font-sans text-xs">
                        {item.description}
                      </span>
                    )}
                  </span>
                  {item.copyable !== false && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => copyToClipboard(formatValue(item.value), item.label)}
                      className="shrink-0"
                      aria-label={
                        copiedField === item.label
                          ? `${item.label} copied to clipboard`
                          : `Copy ${item.label} to clipboard`
                      }
                    >
                      {copiedField === item.label ? (
                        <Check className="text-success h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span className="sr-only">
                        {copiedField === item.label ? "Copied" : "Copy"}
                      </span>
                    </Button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
            {emptyHint}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
