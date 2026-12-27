"use client"

import { useEffect, useMemo, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { useRun, type RunContext } from "@/components/net/use-run"
import { useIsElectron } from "@/components/use-is-electron"
import { readHttpInput, readUrl, type HttpInput } from "@/lib/http-input"
import type { ResponseBlock } from "@/lib/http-header-parse"
import { looksLikeHeaders } from "@/lib/http-header-parse"
import { PLACES } from "@/lib/net/globalping/locations"
import type { HttpTrace } from "@/lib/redirect-chain"
import { carriesSecret, takeApart } from "@/lib/url-encode"

export interface AskContext<T> extends RunContext<T> {
  from: string
  // the same address again, so the last answer is not good enough
  fresh: boolean
}

interface HttpToolOptions<T> {
  slug: string
  // what a bare name means
  scheme: "http" | "https"
  ask: (url: string, context: AskContext<T>) => Promise<T>
  read: (blocks: ResponseBlock[], url: string | null) => T
  traceOf: (answer: T) => HttpTrace
}

const known = new Set(PLACES.map((place) => place.code))

const isPrivate = (text: string) => {
  const parts = takeApart(text)
  return parts !== null && carriesSecret(parts)
}
const leadsToSecret = (url: string | null | undefined) => Boolean(url && isPrivate(url))

// one field for all three http tools: an address goes out on submit, pasted headers are read at once
export function useHttpTool<T>({ slug, scheme, ask, read, traceOf }: HttpToolOptions<T>) {
  const desktop = useIsElectron()
  const [query, setQuery] = useQueryStates(
    {
      url: parseAsString.withDefault(""),
      from: parseAsString.withDefault(""),
      // the panels of earlier versions; links that carry it still open here
      tab: parseAsString,
    },
    { history: "replace" }
  )
  // never written to the address bar: headers, curl commands and sign-in links carry secrets
  const [held, setHeld] = useState<{ text: string; over: string } | null>(null)
  // it belongs to the address it was pasted over, so a new link still replaces it
  const pasted = held?.over === query.url ? held.text : null
  // the address pasted headers answer for, when they do not say so themselves
  const [source, setSource] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState<{ url: string; reason: string } | null>(null)
  const [user, setUser] = useState<{ name: string; url: string } | null>(null)

  const from =
    query.from === "device" && desktop
      ? "device"
      : known.has(query.from)
        ? query.from
        : desktop
          ? "device"
          : "US"

  const asIs = pasted === null ? readUrl(query.url, scheme) : null
  const request = useRun<[url: string, from: string, fresh: boolean], T>(
    (context, url, from, fresh) => ask(url, { ...context, from, fresh }),
    {
      name: `${slug}/answer`,
      input: asIs?.kind === "url" ? [asIs.url, from, false] : null,
      // a sign-in link is not kept, whether it was typed or is where a short link leads
      by: (url, from) => (isPrivate(url) ? null : [url, from]),
      worth: (answer) => {
        const { hops, next } = traceOf(answer)
        return hops.length > 0 && ![next, ...hops.map((hop) => hop.url)].some(leadsToSecret)
      },
    }
  )

  const text = pasted ?? query.url
  const local = useMemo<Extract<HttpInput, { kind: "headers" | "error" }> | null>(() => {
    if (pasted === null || !looksLikeHeaders(pasted)) return null
    const input = readHttpInput(pasted, scheme, source)
    return input.kind === "headers" || input.kind === "error" ? input : null
  }, [pasted, source, scheme])
  const fromPaste = useMemo(
    () => (local?.kind === "headers" ? read(local.blocks, local.url) : null),
    [local, read]
  )

  const askedUrl = request.asked?.[0] ?? null

  const keep = (address: string) => {
    const secret = isPrivate(address)
    // the same object again, because the effect below calls this on every render
    setHeld((last) =>
      !secret ? null : last?.text === address && !last.over ? last : { text: address, over: "" }
    )
    void setQuery({ url: secret ? null : address || null, tab: null })
  }

  // a link can open this page with a secret in it, and the first write of a page can be dropped
  const exposed = isPrivate(query.url)
  useEffect(() => {
    if (exposed) keep(query.url)
  })

  // beside is whether the pasted headers were added next to the address, not in place of it
  const change = (next: string, beside = false) => {
    setError(null)
    setUser(null)
    if (looksLikeHeaders(next)) {
      // headers that arrive after a failure are the ones the curl command was offered for
      const wanted = hidden?.url ?? (request.error !== null ? askedUrl : null)
      if (local === null) {
        setSource(wanted && (!text || text === wanted) ? wanted : beside ? text || null : null)
      }
      setHidden(null)
      request.reset()
      setHeld({ text: next, over: query.url })
      return
    }
    // an emptied field is about to receive what the curl command printed
    if (next) setHidden(null)
    if (/\s/.test(next.trim())) setHeld({ text: next, over: query.url })
    else keep(next)
  }

  const run = (typed = text, place = from) => {
    if (local) return
    const input = readUrl(typed, scheme)
    setHidden(null)
    setUser(null)
    if (input.kind !== "url") {
      request.reset()
      setError(input.kind === "error" ? input.message : "Enter a web address, such as example.com.")
      return
    }
    setError(null)
    if (input.user) setUser({ name: input.user, url: input.url })
    keep(input.url)
    if (input.hidden && place !== "device") {
      request.reset()
      setHidden({ url: input.url, reason: input.hidden })
      return
    }
    const again = askedUrl === input.url && request.asked?.[1] === place && request.data !== null
    request.run(input.url, place, again)
  }

  return {
    text,
    change,
    run,
    stop: request.stop,
    busy: request.busy,
    error: error ?? (local?.kind === "error" ? local.message : null),
    // headers were pasted, so there is nothing to send
    isPaste: local !== null,
    data: local ? fromPaste : request.data,
    failure: local ? null : request.error,
    at: local ? null : request.at,
    hidden,
    // what stood before an @ and was left out
    user,
    // whether the address itself may open something
    isPrivate: pasted !== null && local === null && isPrivate(pasted),
    unlinked: pasted !== null,
    // the address behind a failure, for the curl fallback
    asked: askedUrl,
    from,
    setFrom: (next: string) => void setQuery({ from: next }),
    desktop,
  }
}

export type HttpTool<T> = ReturnType<typeof useHttpTool<T>>
