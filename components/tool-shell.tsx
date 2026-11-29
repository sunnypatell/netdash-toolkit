"use client"

import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type LazyExoticComponent,
} from "react"
import type React from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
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
  getToolsByCategory,
  type ToolDefinition,
} from "@/lib/tool-registry"
import { rememberToolVisit } from "@/lib/tool-memory"
import { loadTool } from "@/lib/tool-loaders"

const RELATED_MAX = 6

// one lazy component per slug, at module scope: a fresh identity per render would remount the tool
const lazyTools = new Map<string, LazyExoticComponent<ComponentType>>()

function lazyTool(slug: string): LazyExoticComponent<ComponentType> {
  const existing = lazyTools.get(slug)
  if (existing) return existing
  const created = lazy(() => loadTool(slug))
  lazyTools.set(slug, created)
  return created
}

// most arrivals come from search and have never seen the home page; a collapsed icon rail was the only way out
function Breadcrumb({ tool }: { tool: ToolDefinition }) {
  const category = categories.find((c) => c.id === tool.category)
  return (
    <nav aria-label="Breadcrumb">
      <ol className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
        <li>
          <Link
            href="/"
            className="focus-visible:ring-ring focus-visible:ring-offset-background hover:text-foreground rounded underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            All tools
          </Link>
        </li>
        {category && (
          <li className="flex items-center gap-1">
            <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
            {/* the home page reads ?cat=, so this lands on the category already filtered */}
            <Link
              href={`/?cat=${category.id}`}
              className="focus-visible:ring-ring focus-visible:ring-offset-background hover:text-foreground rounded underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              {category.label}
            </Link>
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
  const category = categories.find((c) => c.id === tool.category)
  const siblings = getToolsByCategory(tool.category)
    .filter((t) => t.slug !== tool.slug)
    .slice(0, RELATED_MAX)

  if (siblings.length === 0) return null

  return (
    <section aria-labelledby="related-tools" className="border-border border-t pt-6">
      <h2 id="related-tools" className="text-muted-foreground text-xs font-medium">
        More in {category?.label ?? "this category"}
      </h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {siblings.map((sibling) => (
          <li key={sibling.slug}>
            <Link
              href={`/tools/${sibling.slug}`}
              className="border-border hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-ring focus-visible:ring-offset-background inline-flex h-8 items-center rounded-full border px-3 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              {sibling.title}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

// the placeholder repeats ToolHeader's title and geometry so the swap does not jump
function ToolSkeleton({ tool, note }: { tool: ToolDefinition; note: React.ReactNode }) {
  const Icon = tool.icon
  return (
    <div className="space-y-6" role="status" aria-live="polite">
      <div className="flex min-w-0 items-start gap-3">
        <Icon className="text-muted-foreground mt-1 size-6 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-balance">{tool.title}</h1>
          <p className="text-muted-foreground mt-1 max-w-3xl text-sm text-pretty">
            {tool.description}
          </p>
          {note && <div className="mt-2">{note}</div>}
        </div>
      </div>

      <div className="space-y-3" aria-hidden="true">
        <div className="bg-muted h-28 animate-pulse rounded-lg" />
        <div className="bg-muted h-40 animate-pulse rounded-lg" />
      </div>

      <span className="sr-only">Loading {tool.title}</span>
    </div>
  )
}

// its own suspense boundary: useSearchParams would otherwise drop the whole shell out of the static html
function RememberVisit({ slug }: { slug: string }) {
  const params = useSearchParams()
  const search = params.toString()
  // recents resume the last input, so this follows every url change, not just arrival
  useEffect(() => {
    rememberToolVisit(slug, search ? `?${search}` : "")
  }, [slug, search])
  return null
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
        {pinned ? "Unpin" : "Pin"}
      </Button>
      <Button variant="ghost" size="sm" onClick={copyLink}>
        <Link2 aria-hidden="true" />
        Copy link
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={onReset}
        title="Clear every input back to its default"
      >
        <RotateCcw aria-hidden="true" />
        Reset
      </Button>
    </div>
  )
}

// react.lazy, not next/dynamic: a module-scope next/dynamic map preloaded all 48 tool chunks on every tool page
export function ToolShell({ slug }: { slug: string }) {
  // bumped by reset: remounting clears the state a tool keeps outside the url
  const [resetKey, setResetKey] = useState(0)

  const tool = useMemo(() => getToolBySlug(slug), [slug])
  const Tool = tool ? lazyTool(tool.slug) : null

  // unreachable: dynamicParams=false 404s unknown slugs before this renders
  if (!tool || !Tool) return null

  // one slot, every tool, under the title: offline-only tools need no note at all
  const note =
    tool.runtime && !(tool.runtime.offline && !tool.runtime.desktopOnly?.length) ? (
      <div className="border-warning/60 border-l-2 pl-3">
        <RuntimeDisclosure tool={tool} />
      </div>
    ) : null

  return (
    <div className="space-y-4">
      <Suspense fallback={null}>
        <RememberVisit slug={tool.slug} />
      </Suspense>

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

      <ToolHeaderNote.Provider value={note}>
        <Suspense fallback={<ToolSkeleton tool={tool} note={note} />}>
          {/* the rule cannot see through the module-scope table; the identity per slug is stable */}
          {/* eslint-disable-next-line react-hooks/static-components */}
          <Tool key={resetKey} />
        </Suspense>
      </ToolHeaderNote.Provider>

      <div className="pt-2">
        <RelatedTools tool={tool} />
      </div>
    </div>
  )
}
