"use client"

import { useMemo, useSyncExternalStore, type ReactNode } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import {
  renderQueryString,
  unstable_createAdapterProvider,
  type unstable_AdapterInterface,
  type unstable_UpdateUrlFunction,
} from "nuqs/adapters/custom"
import { enableHistorySync } from "nuqs/adapters/react"
import { ROUTED } from "@/lib/tool-handoff"

const MOVED = "netdash:address"
// goes in the title nobody reads, to tell our own writes from the router's
const OWN = "netdash"

const plain = (path: string) => path.replace(/\/$/, "")

function watchHistory() {
  enableHistorySync()
  const nuqsReplace = history.replaceState
  for (const method of ["pushState", "replaceState"] as const) {
    history[method] = (state: unknown, title: string, url?: string | URL | null) => {
      History.prototype[method].call(history, state, title, url)
      if (title === OWN) return
      // next writes from an insertion effect, where react forbids asking for a render
      queueMicrotask(() => {
        // nuqs drops the writes it still had queued when it sees someone else's
        nuqsReplace.call(history, history.state, "", location.href)
        window.dispatchEvent(new Event(MOVED))
        window.dispatchEvent(new Event(ROUTED))
      })
    }
  }
}

if (typeof window !== "undefined" && !("nuqs" in history)) watchHistory()

function subscribe(listener: () => void) {
  window.addEventListener(MOVED, listener)
  window.addEventListener("popstate", listener)
  return () => {
    window.removeEventListener(MOVED, listener)
    window.removeEventListener("popstate", listener)
  }
}

// on the server useSearchParams would drop every tool out of the static html
const useTarget: () => { toString(): string } =
  typeof window === "undefined" ? () => "" : useSearchParams

let settled = { page: "", search: "" }

// next can render a page before or after its address changes, so each keeps the query it was opened with
function searchOf(page: string, target: string): string {
  if (plain(location.pathname) === page) settled = { page, search: location.search }
  return settled.page === page ? settled.search : target
}

function pick(search: string, keys: readonly string[]): string {
  const found = new URLSearchParams(search)
  for (const key of [...found.keys()]) if (!keys.includes(key)) found.delete(key)
  return found.toString()
}

function useAddress(keys: string[]): unstable_AdapterInterface {
  const page = plain(usePathname() ?? "")
  const target = useTarget().toString()
  const query = useSyncExternalStore(
    subscribe,
    () => pick(searchOf(page, target), keys),
    () => ""
  )
  const searchParams = useMemo(() => new URLSearchParams(query), [query])
  const updateUrl = useMemo<unstable_UpdateUrlFunction>(
    () => (search, options) => {
      // a write that was still queued when its page was left
      if (plain(location.pathname) !== page) return
      const url = new URL(location.href)
      url.search = renderQueryString(search)
      history[options.history === "push" ? "pushState" : "replaceState"](history.state, OWN, url)
      window.dispatchEvent(new Event(MOVED))
    },
    [page]
  )
  return { searchParams, pathname: page, updateUrl }
}

const AddressAdapter = unstable_createAdapterProvider(useAddress)

export function UrlStateProvider({ children }: { children: ReactNode }) {
  return <AddressAdapter>{children}</AddressAdapter>
}
