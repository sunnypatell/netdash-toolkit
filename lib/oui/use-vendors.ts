"use client"

import { useEffect, useState } from "react"
import { lookupPrefixes, type LookupResult, type Registration } from "./lookup"

export interface Vendors {
  // no entry means not checked yet, or that the registry file did not arrive
  found: ReadonlyMap<string, Registration>
  busy: boolean
  error: unknown
  retry: () => void
}

const NOTHING: LookupResult = { found: new Map(), error: null }

export function useVendors(hexes: readonly string[]): Vendors {
  const key = [...new Set(hexes)].sort().join(" ")
  const [answer, setAnswer] = useState({ key: "", ...NOTHING })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!key) return
    let stale = false
    void lookupPrefixes(key.split(" ")).then((result) => {
      if (!stale) setAnswer({ key, ...result })
    })
    return () => {
      stale = true
    }
  }, [key, attempt])

  const current = answer.key === key
  return {
    found: answer.found,
    busy: key !== "" && !current,
    error: key !== "" && current ? answer.error : null,
    retry: () => {
      setAnswer({ key: "", ...NOTHING })
      setAttempt((n) => n + 1)
    },
  }
}
