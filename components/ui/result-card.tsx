"use client"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Copy, Check } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { useSettledText } from "@/components/use-settled-text"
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
    <section className={cn("min-w-0 space-y-2", className)} aria-label={title}>
      {/* as tall as with the copy button, so headings side by side share a line */}
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b pb-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{title}</h2>
          {badges && badges.length > 0 && (
            // a roleless div cannot carry a name; group can
            <div role="group" aria-label="Result tags" className="flex flex-wrap gap-1">
              {badges.map((badge) => (
                <Badge key={badge.label} variant={badge.variant || "secondary"}>
                  {badge.label}
                </Badge>
              ))}
            </div>
          )}
        </div>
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
      {description && <p className="text-muted-foreground text-sm">{description}</p>}
      {/* the visible table is not live: it would re-read on every keystroke */}
      <span role="status" className="sr-only">
        {announcement}
      </span>
      {displayData.length > 0 ? (
        // a spec sheet, not a stack of boxes: label, value and copy on one row, about twice as dense
        <dl className="divide-border divide-y">
          {displayData.map((item, index) => (
            // a dl group may hold only dt and dd, so the copy button lives inside the dd
            <div
              key={index}
              className={cn(
                "grid grid-cols-1 gap-x-3 py-1 sm:grid-cols-[minmax(8rem,14rem)_1fr] sm:items-center",
                // a 10% primary wash put primary text at 4.38:1; a rule marks the row without tinting what is on it
                item.highlight && "border-l-primary -ml-3 border-l-2 pl-2.5"
              )}
            >
              <dt className="text-muted-foreground text-xs sm:text-sm">{item.label}</dt>
              <dd className="flex min-w-0 items-center justify-between gap-3">
                <span
                  className={cn(
                    "min-w-0 font-mono text-[0.8125rem] leading-5 wrap-anywhere break-all",
                    item.highlight && "font-semibold"
                  )}
                >
                  {formatValue(item.value)}
                  {item.description && (
                    <span className="text-muted-foreground mt-0.5 block font-sans text-xs wrap-anywhere [word-break:normal]">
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
    </section>
  )
}
