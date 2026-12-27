import { useLayoutEffect, useRef } from "react"
import { hostOr, type Draft } from "@/lib/dns-records-build/record"

export interface SavedDraft {
  // left out for a record that came in a link and was never edited
  state?: unknown
  // the part of the owner name that is not the domain: selector, port or service
  name: string
  value: string
}

export interface PanelProps {
  domain: string
  onDomainChange: (domain: string) => void
  // what a shared link carried
  link: { name: string; values: string[] }
  saved: SavedDraft | undefined
  onEdit: (draft: SavedDraft) => void
}

interface DraftOptions<S> {
  start: S
  read: (link: PanelProps["link"]) => S | null
  build: (state: S, host: string) => Draft
  nameOf?: (state: S) => string
}

export function useDraft<S>(
  { domain, link, saved, onEdit }: PanelProps,
  { start, read, build, nameOf }: DraftOptions<S>
) {
  // read on every render: the first one has no address yet, and the search box can bring another record
  const state = (saved?.state as S | undefined) ?? read(link) ?? start
  const newest = useRef(state)
  useLayoutEffect(() => {
    newest.current = state
  })
  const host = hostOr(domain)

  const edit = (next: S) => {
    newest.current = next
    onEdit({
      state: next,
      name: nameOf?.(next) ?? "",
      value: build(next, host)
        .records.map((record) => record.value)
        .join("\n"),
    })
  }
  // for work that ends later, so it cannot bring back what was typed over meanwhile
  const patch = (part: Partial<S>) => edit({ ...newest.current, ...part })
  return { state, edit, patch, host }
}
