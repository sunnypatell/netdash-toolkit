"use client"

import { useEffect, useState } from "react"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { isChunkError, reloadForNewBuild } from "@/lib/chunk-reload"
import { REPO_URL } from "@/lib/site"

export interface ErrorScreenProps {
  error: unknown
  retry: () => void
}

// global-error is also rendered once at build time, where there is no window
const place = () =>
  typeof window === "undefined" ? { origin: "", pathname: "/", search: "" } : window.location

function words(error: unknown) {
  if (!isChunkError(error))
    return {
      title: "This page stopped working",
      detail:
        "Something in it failed. Your saved projects are not affected. Try again, or start with empty inputs if it keeps happening.",
    }
  if (navigator.onLine === false)
    return {
      title: "This part is not saved for offline use",
      detail: "Open it once while you are connected and it will work without a connection later.",
    }
  return {
    title: "Part of this page did not download",
    detail: "A new version probably went out while this tab was open. Reload to get it.",
  }
}

export function ErrorScreen({ error, retry }: ErrorScreenProps) {
  const chunk = isChunkError(error)
  // null until the automatic reload has been decided, so the message does not flash before it
  const [leaving, setLeaving] = useState<boolean | null>(chunk ? null : false)

  useEffect(() => {
    if (chunk) setLeaving(reloadForNewBuild())
  }, [chunk])

  if (leaving !== false)
    return (
      <p role="status" className="text-muted-foreground py-8 text-sm">
        Loading the new version
      </p>
    )

  const { title, detail } = words(error)
  const message = error instanceof Error ? error.message : String(error)
  const { origin, pathname, search } = place()
  const report = `${REPO_URL}/issues/new?title=${encodeURIComponent(`Error on ${pathname}`)}`

  return (
    <div className="max-w-2xl space-y-5 py-2 sm:py-8">
      <div role="alert">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
        <p className="text-muted-foreground mt-2 text-pretty">{detail}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={chunk ? () => window.location.reload() : retry}>
          <RotateCcw aria-hidden="true" />
          {chunk ? "Reload the page" : "Try again"}
        </Button>
        {!chunk && search && (
          <Button variant="outline" asChild>
            {/* a full load, so no state survives from the input that broke it */}
            <a href={pathname}>Start with empty inputs</a>
          </Button>
        )}
        <Button variant="outline" asChild>
          <a href={`${origin}/`}>All tools</a>
        </Button>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">What went wrong</summary>
        <pre className="bg-muted mt-2 overflow-x-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap">
          {message}
        </pre>
        <p className="text-muted-foreground mt-2">
          If it happens every time,{" "}
          <a href={report} className="text-link underline underline-offset-4">
            report it on GitHub
          </a>{" "}
          with this message.
        </p>
      </details>
    </div>
  )
}
