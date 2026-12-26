"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { Pin } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { setSearchField } from "@/components/command-palette"
import { OmniAnswer, OmniField, OmniResults } from "@/components/omnibox"
import { Checkbox } from "@/components/ui/checkbox"
import { Examples } from "@/components/ui/examples"
import { Label } from "@/components/ui/label"
import { useOmnibox } from "@/components/use-omnibox"
import { keepQuickAnswer } from "@/components/use-quick-answer"
import { useSlashKeyOn } from "@/components/use-slash-key"
import { useToolMemory } from "@/components/use-tool-memory"
import { recentInput, resumeHref } from "@/lib/tool-memory"
import {
  categories,
  getToolsByCategory,
  isOffline,
  offlineToolCount,
  tools,
  type ToolDefinition,
} from "@/lib/tool-registry"
import { cn } from "@/lib/utils"

// one of each kind the box knows, so the range is shown and not described
const EXAMPLES = [
  "cloudflare.com",
  "10.20.0.0/22",
  "AS13335",
  "00:1b:63:84:45:e6",
  "*/15 9-17 * * 1-5",
]

const START = [
  ["my-connection", "My IP address"],
  ["lookup", "IP or domain info"],
  ["dns-tools", "DNS records"],
  ["ping-traceroute", "Ping a host"],
  ["subnet-calculator", "Subnet calculator"],
  ["speed-test", "Speed test"],
] as const

const never = () => () => {}
// links like /?q=1.1.1.1 fill the box
const askedInUrl = () => new URLSearchParams(window.location.search).get("q") ?? ""

const focusRing = "focus-visible:ring-ring outline-none focus-visible:ring-2"

function PinnedAndRecent() {
  const { pins, recents } = useToolMemory()
  const entries = [
    ...pins.map((tool) => ({ tool, href: `/tools/${tool.slug}/`, input: null, pinned: true })),
    ...recents
      .filter(({ tool }) => !pins.some((pin) => pin.slug === tool.slug))
      .map((recent) => ({
        tool: recent.tool,
        href: resumeHref(recent),
        input: recentInput(recent),
        pinned: false,
      })),
  ]

  return (
    <section aria-labelledby="yours" className="pt-6">
      <h2 id="yours" className="text-muted-foreground text-sm">
        Pinned and recent
      </h2>
      {/* one line whatever is in it: the list arrives after the static page and must not push the rest */}
      {entries.length === 0 ? (
        <p className="text-muted-foreground flex h-11 items-center text-sm">
          Tools you open show up here with what you last typed.
        </p>
      ) : (
        <ul className="scrollbar-slim -mx-2 flex h-11 items-center overflow-x-auto overflow-y-hidden">
          {entries.map(({ tool, href, input, pinned }) => (
            <li key={tool.slug} className="shrink-0">
              <AppLink
                href={href}
                className={cn(
                  "hover:bg-foreground/5 flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm focus-visible:ring-inset",
                  focusRing
                )}
              >
                {pinned && (
                  <Pin className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="font-medium whitespace-nowrap">{tool.label}</span>
                {pinned && <span className="sr-only">pinned</span>}
                {input && (
                  <span className="text-muted-foreground max-w-48 truncate font-mono text-[0.8125rem]">
                    {input}
                  </span>
                )}
              </AppLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ToolRow({ tool }: { tool: ToolDefinition }) {
  return (
    <li>
      <AppLink
        href={`/tools/${tool.slug}/`}
        className={cn(
          "hover:bg-foreground/5 -mx-2 block scroll-mt-20 rounded-md px-2 py-2 sm:grid sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4 sm:py-1.5",
          focusRing
        )}
      >
        <span className="block text-sm font-medium">{tool.title}</span>
        <span className="text-muted-foreground block text-[0.8125rem] leading-snug text-pretty sm:text-sm">
          {tool.description}
        </span>
      </AppLink>
    </li>
  )
}

function AllTools() {
  const [quiet, setQuiet] = useState(false)
  const shown = useMemo(
    () =>
      categories
        .map((category) => ({
          category,
          list: getToolsByCategory(category.id).filter((tool) => !quiet || isOffline(tool)),
        }))
        .filter(({ list }) => list.length > 0),
    [quiet]
  )

  return (
    <section aria-labelledby="all-tools" className="pt-8">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b pb-2">
        <h2 id="all-tools" className="text-base font-semibold">
          {quiet ? `${offlineToolCount()} of ${tools.length} tools` : `All ${tools.length} tools`}
        </h2>
        <div className="flex min-h-9 items-center gap-2.5">
          <Checkbox
            id="private-only"
            checked={quiet}
            onCheckedChange={(checked) => setQuiet(checked === true)}
          />
          <Label htmlFor="private-only" className="min-h-6 font-normal">
            Only tools that send nothing
          </Label>
        </div>
      </div>
      <nav aria-label="Categories" className="-mx-2 flex flex-wrap pt-2 lg:hidden">
        {shown.map(({ category }) => (
          <a
            key={category.id}
            href={`#${category.id}`}
            className={cn(
              "text-link inline-flex min-h-9 items-center rounded-md px-2 text-sm underline-offset-4 hover:underline",
              focusRing
            )}
          >
            {category.label}
          </a>
        ))}
      </nav>
      {shown.map(({ category, list }) => (
        <section
          key={category.id}
          id={category.id}
          aria-labelledby={`${category.id}-title`}
          className="scroll-mt-18 border-b py-4 last:border-b-0 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-6 lg:py-5"
        >
          <div className="pb-1 lg:pt-1.5">
            <h3 id={`${category.id}-title`} className="text-sm font-semibold">
              {category.label}
            </h3>
            <p className="text-muted-foreground text-[0.8125rem] text-pretty lg:mt-1">
              {category.description}
            </p>
          </div>
          <ul>
            {list.map((tool) => (
              <ToolRow key={tool.slug} tool={tool} />
            ))}
          </ul>
        </section>
      ))}
    </section>
  )
}

export function Dashboard() {
  const asked = useSyncExternalStore(never, askedInUrl, () => "")
  const omni = useOmnibox({ initial: asked })
  const slash = useSlashKeyOn()
  const { setText, query } = omni
  const searching = query !== ""

  useEffect(keepQuickAnswer, [])

  // the box sticks to the top, so results that start above the fold have to be scrolled back to
  useEffect(() => {
    if (searching) document.getElementById("search")?.scrollIntoView({ block: "start" })
  }, [searching])

  return (
    <div>
      <h1 className="text-xl font-semibold text-balance sm:text-2xl">
        Look up a host, an address or a network
      </h1>
      <p className="text-muted-foreground mt-1 max-w-3xl text-sm text-pretty sm:text-base">
        Free, with no account. {offlineToolCount()} of {tools.length} tools run entirely on your
        device. The rest name the service they ask.
      </p>

      <div id="search" className="bg-background sticky top-0 z-10 scroll-mt-0 pt-4 pb-2">
        <OmniField
          omni={omni}
          inputRef={setSearchField}
          className="border-input bg-card focus-within:border-ring focus-within:ring-ring h-13 rounded-lg border focus-within:ring-2"
        >
          {slash && query === "" && (
            <kbd
              aria-hidden="true"
              className="text-muted-foreground mr-2 hidden rounded border px-1.5 text-xs sm:inline"
            >
              /
            </kbd>
          )}
        </OmniField>
      </div>

      {searching ? (
        <>
          <OmniAnswer omni={omni} />
          <OmniResults omni={omni} className="-mx-3 pb-6" />
        </>
      ) : (
        // the search box stays on top, so focus moving backwards has to stop below it
        <div className="[&_:is(a,button,input)]:scroll-mt-20">
          <Examples
            values={EXAMPLES}
            onPick={(value) => {
              setText(value)
              document.querySelector<HTMLInputElement>("#search input")?.focus()
            }}
          />
          <section aria-labelledby="start" className="pt-6">
            <h2 id="start" className="text-muted-foreground pb-2 text-sm">
              Start here
            </h2>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              {START.map(([slug, label]) => (
                <li key={slug}>
                  <AppLink
                    href={`/tools/${slug}/`}
                    className={cn(
                      "border-input hover:bg-foreground/5 flex h-full min-h-11 items-center rounded-md border px-3 py-1.5 text-sm font-medium text-balance",
                      focusRing
                    )}
                  >
                    {label}
                  </AppLink>
                </li>
              ))}
            </ul>
          </section>
          <PinnedAndRecent />
          <AllTools />
        </div>
      )}
    </div>
  )
}
