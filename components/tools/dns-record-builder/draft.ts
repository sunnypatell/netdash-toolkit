import { useRef, useState } from "react"
import { hostOr, type Draft } from "@/lib/dns-records-build/record"

export interface SavedDraft {
  state: unknown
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
  const [state, setState] = useState<S>(() => (saved ? (saved.state as S) : (read(link) ?? start)))
  const newest = useRef(state)
  const host = hostOr(domain)

  const edit = (next: S) => {
    newest.current = next
    setState(next)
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
