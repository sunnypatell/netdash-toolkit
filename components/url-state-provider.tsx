"use client"

import type { ReactNode } from "react"
import { NuqsAdapter, enableHistorySync } from "nuqs/adapters/react"

// the next adapter reads useSearchParams, which drops every tool out of the static html
enableHistorySync()

export function UrlStateProvider({ children }: { children: ReactNode }) {
  return <NuqsAdapter>{children}</NuqsAdapter>
}
