"use client"

import { useSyncExternalStore } from "react"
import { getQuota, measurementUrl, subscribeQuota } from "@/lib/net/globalping/client"

const TIME = { hour: "numeric", minute: "2-digit" } as const

// credit, the public-results notice globalping's terms call for, and what is left of the free hour
export function ProbeNote({ measurementId }: { measurementId?: string }) {
  const quota = useSyncExternalStore(subscribeQuota, getQuota, () => null)
  return (
    <p className="text-muted-foreground text-xs text-pretty">
      Measured by{" "}
      <a
        href={measurementId ? measurementUrl(measurementId) : "https://globalping.io"}
        target="_blank"
        rel="noopener noreferrer"
        className="text-link underline-offset-4 hover:underline"
      >
        Globalping
        <span className="sr-only"> (opens in a new tab)</span>
      </a>{" "}
      volunteer probes. Results are public to anyone with the link.
      {quota && quota.remaining < quota.limit && (
        <span className="tabular">
          {" "}
          {quota.remaining} of {quota.limit} free tests left, refilled at{" "}
          {new Date(quota.resetsAt).toLocaleTimeString([], TIME)}.
        </span>
      )}
    </p>
  )
}
