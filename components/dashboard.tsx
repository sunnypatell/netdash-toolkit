"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Clock, Cloud, CornerDownLeft, Pin, Search, Star, WifiOff, X } from "lucide-react"
import { ShortcutHint } from "@/components/command-palette"
import { useToolMemory } from "@/components/use-tool-memory"
import { resumeHref } from "@/lib/tool-memory"
import type { QuickAnswer } from "@/lib/quick-answer"
import { useQuickAnswer } from "@/components/use-quick-answer"
import { BitRuler } from "@/components/ui/bit-ruler"
import {
  categories,
  categoryLabelOf,
  getPopularTools,
  isOffline,
  offlineToolCount,
  searchTools,
  tools,
  type ToolCategory,
  type ToolDefinition,
} from "@/lib/tool-registry"

const popularTools = getPopularTools()
const offlineCount = offlineToolCount()
const networkCount = tools.length - offlineCount

type RuntimeFilter = "all" | "offline" | "network"
type CategoryFilter = ToolCategory | "all"

const SEARCH_ID = "tool-search"

// the exception carries the information: 36 tiles reading "runs offline" is noise, 12 reading "sends data" is not
function RuntimeMark({ tool }: { tool: ToolDefinition }) {
  if (isOffline(tool)) return null
  return (
    <span className="text-warning inline-flex items-center gap-1 text-xs font-medium">
      <Cloud className="size-3" aria-hidden="true" />
      Sends data
    </span>
  )
}

function ToolTile({
  tool,
  showCategory,
  href,
}: {
  tool: ToolDefinition
  showCategory?: boolean
  href?: string
}) {
  const Icon = tool.icon
  return (
    <Link
      href={href ?? `/tools/${tool.slug}`}
      className={cn(
        "group bg-card hover:border-primary/40 hover:bg-muted/40 flex gap-3 rounded-lg border p-3 transition-colors",
        "focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
      )}
    >
      <span
        className="bg-muted text-foreground group-hover:text-primary mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md transition-colors"
        aria-hidden="true"
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-start gap-1.5">
          <span className="text-foreground min-w-0 flex-1 text-sm leading-snug font-medium">
            {tool.title}
          </span>
        </span>
        <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
          {tool.description}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 empty:mt-0">
          {showCategory && (
            <span className="text-muted-foreground text-xs">{categoryLabelOf(tool)}</span>
          )}
          <RuntimeMark tool={tool} />
        </span>
      </span>
    </Link>
  )
}

function FilterChip({
  active,
  onClick,
  children,
  count,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  count: number
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors",
        "focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
        active
          ? "border-primary bg-primary/10 text-primary"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground bg-transparent"
      )}
    >
      {children}
      {/* full strength: at opacity-70 the count measured 2.83:1 in light, under the 4.5:1 floor */}
      <span className="tabular">{count}</span>
    </button>
  )
}

function SectionHeading({
  icon: Icon,
  title,
  hint,
  count,
  filled,
}: {
  icon: ToolDefinition["icon"]
  title: string
  hint: string
  count: number
  filled?: boolean
}) {
  return (
    <div className="border-border flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b pb-2">
      <h2 className="text-foreground flex items-center gap-2 text-sm font-semibold">
        <Icon className={cn("text-primary size-4", filled && "fill-current")} aria-hidden="true" />
        {title}
      </h2>
      <span className="text-muted-foreground flex-1 text-xs">{hint}</span>
      <span className="text-muted-foreground tabular text-xs">{count}</span>
    </div>
  )
}

function QuickAnswerCard({ answer }: { answer: QuickAnswer }) {
  const [primary, ...rest] = answer.actions
  return (
    <section
      aria-label={answer.title}
      className="bg-background border-primary/40 border-l-primary max-w-3xl rounded-lg border border-l-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-3">
        <h2 className="text-sm font-semibold">{answer.title}</h2>
        <Button size="sm" asChild>
          <Link href={primary.href}>{primary.label}</Link>
        </Button>
      </div>
      {answer.bits && (
        <div className="px-4 pt-3">
          <BitRuler address={answer.bits.address} prefix={answer.bits.prefix} />
        </div>
      )}
      {answer.facts.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-6 px-4 pt-2 sm:grid-cols-[auto_1fr]">
          {answer.facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground pt-1.5 text-xs">{f.label}</dt>
              <dd className="font-mono text-[0.8125rem] leading-5 break-all sm:pt-1">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-2 pb-3">
        {rest.map((a) => (
          <Link
            key={a.slug}
            href={a.href}
            className="text-primary focus-visible:ring-ring rounded-sm text-xs font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {a.label}
          </Link>
        ))}
      </div>
    </section>
  )
}

const RUNTIMES: readonly RuntimeFilter[] = ["all", "offline", "network"]

// back from a tool used to land on a blank search; the filters live in the url instead.
// read after mount, not through useSearchParams, which would empty the page's static html
function useFiltersInUrl({
  query,
  runtime,
  category,
  setQuery,
  setRuntime,
  setCategory,
}: {
  query: string
  runtime: RuntimeFilter
  category: CategoryFilter
  setQuery: (q: string) => void
  setRuntime: (r: RuntimeFilter) => void
  setCategory: (c: CategoryFilter) => void
}) {
  // state, not a ref: the write must wait for the render that carries the restored values
  const [restored, setRestored] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const q = params.get("q")
    const cat = params.get("cat")
    const rt = params.get("runtime")
    if (q) setQuery(q.slice(0, 200))
    if (cat && categories.some((c) => c.id === cat)) setCategory(cat as ToolCategory)
    if (rt && (RUNTIMES as readonly string[]).includes(rt)) setRuntime(rt as RuntimeFilter)
    setRestored(true)
  }, [setQuery, setRuntime, setCategory])

  useEffect(() => {
    if (!restored) return
    const params = new URLSearchParams()
    if (query.trim()) params.set("q", query)
    if (category !== "all") params.set("cat", category)
    if (runtime !== "all") params.set("runtime", runtime)
    const current = new URLSearchParams(window.location.search)
    params.sort()
    current.sort()
    if (params.toString() !== current.toString()) {
      window.history.replaceState(null, "", params.size ? `/?${params}` : "/")
    }
  }, [restored, query, runtime, category])
}

export function Dashboard() {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const [runtime, setRuntime] = useState<RuntimeFilter>("all")
  const [category, setCategory] = useState<CategoryFilter>("all")
  useFiltersInUrl({ query, runtime, category, setQuery, setRuntime, setCategory })
  // localStorage is unreadable during the static render, so both lists arrive after hydration
  const { recents, pins } = useToolMemory()

  const searching = query.trim().length > 0
  const answer = useQuickAnswer(query)

  const byRuntime = useCallback(
    (tool: ToolDefinition) =>
      runtime === "all" || (runtime === "offline" ? isOffline(tool) : !isOffline(tool)),
    [runtime]
  )

  // when someone types, a flat best-first list beats seven headed sections holding one hit each
  const results = useMemo(
    () => (searching ? searchTools(query).filter(byRuntime) : []),
    [query, searching, byRuntime]
  )

  const sections = useMemo(() => {
    if (searching) return []
    return categories
      .filter((c) => category === "all" || c.id === category)
      .map((c) => ({
        category: c,
        items: tools.filter((t) => t.category === c.id && byRuntime(t)),
      }))
      .filter((s) => s.items.length > 0)
  }, [searching, category, byRuntime])

  const recentList = useMemo(() => recents.filter((r) => byRuntime(r.tool)), [recents, byRuntime])
  const pinList = useMemo(() => pins.filter(byRuntime), [pins, byRuntime])

  // recency outranks general popularity, so the two lists stay complementary rather than repeating a tile
  const quickStart = useMemo(() => {
    const seen = new Set([...recentList.map((r) => r.tool.slug), ...pinList.map((t) => t.slug)])
    return popularTools.filter((t) => byRuntime(t) && !seen.has(t.slug))
  }, [byRuntime, recentList, pinList])

  const visibleCount = searching
    ? results.length
    : sections.reduce((sum, s) => sum + s.items.length, 0)

  const filtered = searching || runtime !== "all" || category !== "all"

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    // a recognised address outranks a name match: pasting 10.0.0.0/22 and pressing enter should open it
    if (answer) {
      router.push(answer.actions[0].href)
      return
    }
    const first = results[0]
    if (first) router.push(`/tools/${first.slug}`)
  }

  const clearFilters = () => {
    setQuery("")
    setRuntime("all")
    setCategory("all")
    // the reset control unmounts itself, so focus is moved deliberately; by id to avoid threading a ref through
    const input = document.getElementById(SEARCH_ID)
    if (input instanceof HTMLInputElement) input.focus()
  }

  return (
    <div className="space-y-8 sm:space-y-10">
      <section className="border-border bg-card relative overflow-hidden rounded-xl border">
        <div className="grid-backdrop pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="relative space-y-5 p-4 sm:p-6 lg:p-8">
          <div className="space-y-2">
            <h1 className="text-3xl font-semibold text-balance sm:text-4xl">
              Paste an address, get the answer
            </h1>
            <p className="text-muted-foreground max-w-2xl text-sm leading-relaxed text-pretty sm:text-base">
              {tools.length} tools for subnetting, addressing, config and diagnostics.{" "}
              {offlineCount} run offline and never leave your browser; the other {networkCount} name
              the host they contact before they send anything.{" "}
              <Link
                href="/about"
                className="text-foreground focus-visible:ring-ring rounded-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
              >
                How it works
              </Link>
            </p>
          </div>

          <form onSubmit={onSubmit} role="search" className="max-w-3xl">
            <label htmlFor={SEARCH_ID} className="sr-only">
              Search {tools.length} tools, or paste an address, MAC, port, timestamp or cron line
            </label>
            <div className="relative">
              <Search
                className="text-muted-foreground pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2"
                aria-hidden="true"
              />
              <Input
                id={SEARCH_ID}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tools, or paste 10.0.0.0/22, a MAC or a port"
                autoComplete="off"
                spellCheck={false}
                className="bg-background h-12 pr-3 pl-10 font-mono text-sm sm:pr-44"
              />
              <span className="text-muted-foreground pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 items-center gap-1.5 text-xs sm:flex">
                {searching ? (
                  <>
                    <CornerDownLeft className="size-3" aria-hidden="true" />
                    {answer ? "opens the answer" : "opens the top match"}
                  </>
                ) : (
                  <ShortcutHint />
                )}
              </span>
            </div>
          </form>

          {answer && <QuickAnswerCard answer={answer} />}
        </div>
      </section>

      <section className="space-y-5">
        {/* category leads: ranking runtime first put a privacy taxonomy above the job the visitor came to do */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow mr-1">Category</span>
            <FilterChip
              active={category === "all"}
              onClick={() => setCategory("all")}
              count={tools.length}
            >
              Everything
            </FilterChip>
            {categories.map((c) => (
              <FilterChip
                key={c.id}
                active={category === c.id}
                onClick={() => setCategory(c.id)}
                count={tools.filter((t) => t.category === c.id).length}
              >
                {c.label}
              </FilterChip>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow mr-1">Runtime</span>
            <FilterChip
              active={runtime === "all"}
              onClick={() => setRuntime("all")}
              count={tools.length}
            >
              All tools
            </FilterChip>
            <FilterChip
              active={runtime === "offline"}
              onClick={() => setRuntime("offline")}
              count={offlineCount}
            >
              <WifiOff className="size-3" aria-hidden="true" />
              Runs offline
            </FilterChip>
            <FilterChip
              active={runtime === "network"}
              onClick={() => setRuntime("network")}
              count={networkCount}
            >
              <Cloud className="size-3" aria-hidden="true" />
              Sends data
            </FilterChip>
          </div>
        </div>

        {/* the count is the only feedback a chip click gives, so it gets announced */}
        <p
          className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs"
          aria-live="polite"
        >
          <span className="tabular">
            {visibleCount} of {tools.length} tools shown
          </span>
          {filtered && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-foreground focus-visible:ring-ring focus-visible:ring-offset-background hover:bg-muted inline-flex h-6 items-center gap-1 rounded px-1.5 underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              <X className="size-3" aria-hidden="true" />
              Reset
            </button>
          )}
        </p>

        {searching ? (
          results.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {results.map((tool) => (
                <ToolTile key={tool.slug} tool={tool} showCategory />
              ))}
            </div>
          ) : (
            <div className="border-border rounded-lg border border-dashed p-6 text-center sm:p-8">
              <p className="text-foreground text-sm font-medium">
                Nothing matches &quot;{query}&quot;
              </p>
              <p className="text-muted-foreground mx-auto mt-1 max-w-md text-xs leading-relaxed">
                Search covers names, descriptions and keywords, so terms like cidr, vlsm, mtu, doh,
                oui, base64 and cron all resolve.
              </p>
              <Button size="sm" variant="outline" className="mt-4" onClick={clearFilters}>
                Clear search
              </Button>
            </div>
          )
        ) : (
          <>
            {category === "all" && pinList.length > 0 && (
              <div className="space-y-3">
                <SectionHeading
                  icon={Pin}
                  title="Pinned"
                  hint="Pin a tool from its page to keep it here"
                  count={pinList.length}
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {pinList.map((tool) => (
                    <ToolTile key={tool.slug} tool={tool} showCategory />
                  ))}
                </div>
              </div>
            )}

            {/* the palette already remembered what you opened; the page you land on a week later never showed it */}
            {category === "all" && recentList.length > 0 && (
              <div className="space-y-3">
                <SectionHeading
                  icon={Clock}
                  title="Pick up where you left off"
                  hint="From this browser, most recent first"
                  count={recentList.length}
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {recentList.map((recent) => (
                    <ToolTile
                      key={recent.tool.slug}
                      tool={recent.tool}
                      href={resumeHref(recent)}
                      showCategory
                    />
                  ))}
                </div>
              </div>
            )}

            {category === "all" && quickStart.length > 0 && (
              <div className="space-y-3">
                <SectionHeading
                  icon={Star}
                  filled
                  title="Start here"
                  hint="The ones people open first"
                  count={quickStart.length}
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {quickStart.map((tool) => (
                    <ToolTile key={tool.slug} tool={tool} showCategory />
                  ))}
                </div>
              </div>
            )}

            {sections.map(({ category: c, items }) => (
              <div key={c.id} className="space-y-3">
                <SectionHeading
                  icon={c.icon}
                  title={c.label}
                  hint={c.description}
                  count={items.length}
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {items.map((tool) => (
                    <ToolTile key={tool.slug} tool={tool} />
                  ))}
                </div>
              </div>
            ))}

            {sections.length === 0 && (
              <div className="border-border rounded-lg border border-dashed p-6 text-center sm:p-8">
                <p className="text-foreground text-sm font-medium">No tool matches those filters</p>
                <Button size="sm" variant="outline" className="mt-4" onClick={clearFilters}>
                  Reset filters
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
