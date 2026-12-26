"use client"

import { Fragment, useEffect, useState, type ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { toast } from "sonner"
import { ChevronRight, Link2, Pin, PinOff, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useToolMemory } from "@/components/use-tool-memory"
import { copyText } from "@/lib/clipboard"
import { canonical } from "@/lib/site"
import { togglePin } from "@/lib/tool-memory"
import { RuntimeDisclosure } from "@/components/ui/runtime-badge"
import { ToolHeaderNote } from "@/components/ui/tool-header"
import {
  categories,
  getToolBySlug,
  getRelatedTools,
  type ToolDefinition,
} from "@/lib/tool-registry"
import { rememberToolVisit } from "@/lib/tool-memory"

// most arrivals come from search and have never seen the home page; a collapsed icon rail was the only way out
function Breadcrumb({ tool }: { tool: ToolDefinition }) {
  const category = categories.find((c) => c.id === tool.category)
  return (
    <nav aria-label="Breadcrumb">
      <ol className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
        <li>
          <AppLink
            href="/"
            className="focus-visible:ring-ring focus-visible:ring-offset-background hover:text-foreground rounded underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            All tools
          </AppLink>
        </li>
        {category && (
          <li className="flex items-center gap-1">
            <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
            <AppLink
              href={`/#${category.id}`}
              className="focus-visible:ring-ring focus-visible:ring-offset-background hover:text-foreground rounded underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              {category.label}
            </AppLink>
          </li>
        )}
        <li className="flex items-center gap-1">
          <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
          <span className="text-foreground" aria-current="page">
            {tool.title}
          </span>
        </li>
      </ol>
    </nav>
  )
}

// a tool page used to end in nothing at all: no way back, no next step
function RelatedTools({ tool }: { tool: ToolDefinition }) {
  const siblings = getRelatedTools(tool)

  if (siblings.length === 0) return null

  return (
    <section aria-labelledby="related-tools" className="border-border border-t pt-6">
      <h2 id="related-tools" className="text-muted-foreground text-xs font-medium">
        Related tools
      </h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {siblings.map((sibling) => (
          <li key={sibling.slug}>
            <AppLink
              href={`/tools/${sibling.slug}/`}
              className="border-border hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-ring focus-visible:ring-offset-background inline-flex h-8 items-center rounded-full border px-3 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              {sibling.title}
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

// recents resume the last input. replaceState fires no event, so it is read on the way out
function useRememberVisit(slug: string) {
  useEffect(() => {
    const save = () => rememberToolVisit(slug, window.location.search)
    save()
    window.addEventListener("pagehide", save)
    document.addEventListener("visibilitychange", save)
    return () => {
      window.removeEventListener("pagehide", save)
      document.removeEventListener("visibilitychange", save)
    }
  }, [slug])
}

function ToolActions({ tool, onReset }: { tool: ToolDefinition; onReset: () => void }) {
  const { pins } = useToolMemory()
  const pinned = pins.some((t) => t.slug === tool.slug)

  // the canonical origin, not location.origin: the desktop app runs on 127.0.0.1 and has no address bar
  const copyLink = async () => {
    const ok = await copyText(canonical(`/tools/${tool.slug}/`) + window.location.search)
    if (ok)
      toast.success("Link copied", { description: "It opens this tool with the current input" })
    else
      toast.error("Could not copy the link", {
        description: "Copy it from the address bar instead",
      })
  }

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={pinned}
        onClick={() => togglePin(tool.slug)}
        title={pinned ? "Remove from pinned tools" : "Keep this tool at the top of the home page"}
      >
        {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
        <span className="sr-only sm:not-sr-only">{pinned ? "Unpin" : "Pin"}</span>
      </Button>
      <Button variant="ghost" size="sm" onClick={copyLink}>
        <Link2 aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Copy link</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={onReset}
        title="Clear every input back to its default"
      >
        <RotateCcw aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Reset</span>
      </Button>
    </div>
  )
}

export function ToolShell({ slug, children }: { slug: string; children: ReactNode }) {
  // bumped by reset: remounting clears the state a tool keeps outside the url
  const [resetKey, setResetKey] = useState(0)
  const tool = getToolBySlug(slug)
  useRememberVisit(slug)
  if (!tool) return null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Breadcrumb tool={tool} />
        <ToolActions
          tool={tool}
          onReset={() => {
            // history, not router.replace: the url has to be clear before the remounted tool reads it
            window.history.replaceState(null, "", `/tools/${tool.slug}/`)
            setResetKey((k) => k + 1)
          }}
        />
      </div>

      <ToolHeaderNote.Provider value={<RuntimeDisclosure tool={tool} />}>
        <Fragment key={resetKey}>{children}</Fragment>
      </ToolHeaderNote.Provider>

      <div className="pt-2">
        <RelatedTools tool={tool} />
      </div>
    </div>
  )
}
