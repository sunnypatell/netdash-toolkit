"use client"

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { ChevronRight, Link2, Pin, PinOff, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { AppLink } from "@/components/app-link"
import { forgetRuns } from "@/components/net/use-run"
import { ToolBoundary } from "@/components/tool-boundary"
import { Button } from "@/components/ui/button"
import { RuntimeDisclosure } from "@/components/ui/runtime-badge"
import { ToolHeaderNote } from "@/components/ui/tool-header"
import { useToolMemory } from "@/components/use-tool-memory"
import { copyText } from "@/lib/clipboard"
import { canonical } from "@/lib/site"
import { receiveHandOff } from "@/lib/tool-handoff"
import { rememberToolVisit, togglePin } from "@/lib/tool-memory"
import {
  categoryLabelOf,
  getRelatedTools,
  getToolBySlug,
  type ToolDefinition,
} from "@/lib/tool-registry"
import { searchHoldsSecret } from "@/lib/url-encode"

const crumbClass =
  "focus-visible:ring-ring hover:text-foreground inline-flex min-h-6 items-center rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

// most arrivals come from a search engine and have never seen the home page
function Breadcrumb({ tool }: { tool: ToolDefinition }) {
  const arrow = <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" />
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="text-muted-foreground flex items-center gap-1 text-xs whitespace-nowrap sm:text-sm">
        <li>
          <AppLink href="/" className={crumbClass}>
            All tools
          </AppLink>
        </li>
        <li className="flex min-w-0 items-center gap-1">
          {arrow}
          <AppLink href={`/#${tool.category}`} className={crumbClass}>
            {categoryLabelOf(tool)}
          </AppLink>
        </li>
        {/* the heading right below says it again, and a phone has no room for both */}
        <li className="hidden min-w-0 items-center gap-1 md:flex">
          {arrow}
          <span className="text-foreground truncate" aria-current="page">
            {tool.title}
          </span>
        </li>
      </ol>
    </nav>
  )
}

function RelatedTools({ tool }: { tool: ToolDefinition }) {
  const related = getRelatedTools(tool)
  if (related.length === 0) return null

  return (
    <section aria-labelledby="related-tools" className="border-t pt-4">
      <h2 id="related-tools" className="text-sm font-semibold">
        Related tools
      </h2>
      <ul className="grid gap-x-8 pt-1 lg:grid-cols-2">
        {related.map((other) => (
          <li key={other.slug}>
            <AppLink
              href={`/tools/${other.slug}/`}
              className="hover:bg-foreground/5 focus-visible:ring-ring -mx-2 block rounded-md px-2 py-2 outline-none focus-visible:ring-2"
            >
              <span className="block text-sm font-medium">{other.title}</span>
              <span className="text-muted-foreground block text-[0.8125rem] leading-snug text-pretty">
                {other.description}
              </span>
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

// the first read comes before a tool can take a secret out of its address
const safeSearch = () => {
  const { search } = window.location
  return searchHoldsSecret(search) ? "" : search
}

// replaceState fires no event, so the address is read at a click, enter or leaving the tab
function useRememberVisit(slug: string, crashed: RefObject<boolean>) {
  useEffect(() => {
    const save = () => {
      if (!window.location.pathname.startsWith(`/tools/${slug}`)) return
      rememberToolVisit(slug, crashed.current ? "" : safeSearch())
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter") save()
    }
    save()
    window.addEventListener("pagehide", save)
    document.addEventListener("visibilitychange", save)
    document.addEventListener("click", save, true)
    document.addEventListener("keydown", onKeyDown, true)
    return () => {
      window.removeEventListener("pagehide", save)
      document.removeEventListener("visibilitychange", save)
      document.removeEventListener("click", save, true)
      document.removeEventListener("keydown", onKeyDown, true)
    }
  }, [slug, crashed])
}

// longer than the links any tool writes, so text this long that is not in the address is not in the link
const LONG_TEXT = 500

function linkCarries(tool: ToolDefinition, search: string, body: HTMLElement | null): string {
  if (search !== window.location.search)
    return "It opens this tool. What you entered may hold a password or token, so it is not in the link."
  const what = search ? "It opens this tool with your settings" : "It opens this tool"
  if (tool.notInLink) return `${what}, without ${tool.notInLink}.`
  // a tool marks the place where it holds something back
  if (body?.querySelector("[data-not-in-link]"))
    return `${what}. Part of what you entered is not in the link.`
  const boxes = [...(body?.querySelectorAll<HTMLTextAreaElement>("textarea:not([readonly])") ?? [])]
  if (boxes.some(({ value }) => value.length > Math.max(LONG_TEXT, search.length)))
    return `${what}. The text is too long for a link, so it is not in it.`
  return search ? "It opens this tool with what you entered." : "It opens this tool."
}

function ToolActions({
  tool,
  body,
  onReset,
}: {
  tool: ToolDefinition
  body: RefObject<HTMLDivElement | null>
  onReset: () => void
}) {
  const { pins } = useToolMemory()
  const pinned = pins.some((other) => other.slug === tool.slug)

  // the canonical origin, not location.origin: the desktop app runs on app:// and has no address bar
  const copyLink = async () => {
    const search = safeSearch()
    if (await copyText(canonical(`/tools/${tool.slug}/`) + search))
      toast.success("Link copied", {
        description: linkCarries(tool, search, body.current),
      })
    else
      toast.error("Could not copy the link", {
        description: "Copy it from the address bar instead.",
      })
  }

  const buttonClass = "size-11 sm:h-8 sm:w-auto sm:px-2.5"
  const wordClass = "sr-only sm:not-sr-only"
  return (
    <div className="-mr-2 flex shrink-0 items-center sm:gap-1">
      <Button
        variant="ghost"
        size="sm"
        className={buttonClass}
        onClick={() => togglePin(tool.slug)}
      >
        {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
        <span className={wordClass}>{pinned ? "Unpin" : "Pin"}</span>
      </Button>
      <Button variant="ghost" size="sm" className={buttonClass} onClick={() => void copyLink()}>
        <Link2 aria-hidden="true" />
        <span className={wordClass}>Copy link</span>
      </Button>
      <Button variant="ghost" size="sm" className={buttonClass} onClick={onReset}>
        <RotateCcw aria-hidden="true" />
        <span className={wordClass}>Reset</span>
      </Button>
    </div>
  )
}

export function ToolShell({ slug, children }: { slug: string; children: ReactNode }) {
  // bumped by reset: remounting clears the state a tool keeps outside the url
  const [resets, setResets] = useState(0)
  const crashed = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const tool = getToolBySlug(slug)
  useRememberVisit(slug, crashed)
  useEffect(() => (body.current ? receiveHandOff(slug, body.current) : undefined), [slug, resets])
  if (!tool) return null

  const reset = () => {
    // history, not router.replace: the url has to be clear before the remounted tool reads it
    window.history.replaceState(null, "", `/tools/${tool.slug}/`)
    forgetRuns(`${tool.slug}/`)
    crashed.current = false
    setResets((count) => count + 1)
  }

  return (
    <div className="space-y-4">
      <div className="-mt-2 flex items-center justify-between gap-3 sm:mt-0">
        <Breadcrumb tool={tool} />
        <ToolActions tool={tool} body={body} onReset={reset} />
      </div>
      <p role="status" className="sr-only">
        {resets > 0 && `${tool.title} was reset`}
      </p>

      <ToolHeaderNote.Provider value={<RuntimeDisclosure tool={tool} />}>
        <div ref={body} key={resets}>
          <ToolBoundary
            tool={tool}
            onReset={reset}
            onCrash={() => {
              crashed.current = true
              // or the home page would offer the input that broke it as the way back in
              rememberToolVisit(tool.slug, "")
              forgetRuns(`${tool.slug}/`)
            }}
          >
            {children}
          </ToolBoundary>
        </div>
      </ToolHeaderNote.Provider>

      <div className="pt-4">
        <RelatedTools tool={tool} />
      </div>
    </div>
  )
}
