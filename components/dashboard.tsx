"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Search } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { Button } from "@/components/ui/button"
import { BitRuler } from "@/components/ui/bit-ruler"
import { useQuickAnswer } from "@/components/use-quick-answer"
import { useToolMemory } from "@/components/use-tool-memory"
import type { QuickAnswer } from "@/lib/quick-answer"
import { resumeHref } from "@/lib/tool-memory"
import {
  categories,
  getToolsByCategory,
  isOffline,
  offlineToolCount,
  searchTools,
  tools,
  type ToolDefinition,
} from "@/lib/tool-registry"

const SEARCH_ID = "tool-search"

// one of each kind the box recognises, so the range is shown rather than described
const EXAMPLES = ["cloudflare.com", "1.1.1.1", "AS13335", "10.20.0.0/22", "00:1b:63:84:45:e6"]

const linkFocus =
  "focus-visible:ring-ring rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background"

function ToolRow({ tool, href }: { tool: ToolDefinition; href?: string }) {
  return (
    <AppLink
      href={href ?? `/tools/${tool.slug}`}
      className={`group block border-b py-2.5 ${linkFocus}`}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="group-hover:text-link text-sm font-semibold underline-offset-4 group-hover:underline">
          {tool.title}
        </span>
        {isOffline(tool) && <span className="text-muted-foreground shrink-0 text-xs">offline</span>}
      </span>
      <span className="text-muted-foreground mt-0.5 block text-[0.8125rem] leading-snug text-pretty">
        {tool.description}
      </span>
    </AppLink>
  )
}

function AnswerPanel({ answer }: { answer: QuickAnswer }) {
  return (
    <section aria-label={answer.title} className="bg-card mt-3 rounded-lg border p-4 sm:p-5">
      <h2 className="text-base font-semibold">{answer.title}</h2>
      {answer.bits && (
        <div className="pt-3">
          <BitRuler address={answer.bits.address} prefix={answer.bits.prefix} />
        </div>
      )}
      {answer.facts.length > 0 && (
        <dl className="grid grid-cols-1 gap-x-6 pt-3 sm:grid-cols-[auto_1fr]">
          {answer.facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground pt-1 text-sm">{f.label}</dt>
              <dd className="font-mono text-sm break-all sm:pt-1">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap gap-2 pt-4">
        {answer.actions.map((a, i) => (
          <Button key={a.href} size="sm" variant={i === 0 ? "default" : "outline"} asChild>
            <AppLink href={a.href}>{a.label}</AppLink>
          </Button>
        ))}
      </div>
    </section>
  )
}

export function Dashboard() {
  const router = useRouter()
  const [query, setQuery] = useState("")
  // localStorage is unreadable during the static render, so recents arrive after hydration
  const { recents } = useToolMemory()

  const searching = query.trim().length > 0
  const answer = useQuickAnswer(query)
  const results = useMemo(() => (searching ? searchTools(query) : []), [query, searching])

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    // a recognised address outranks a name match: pasting 10.0.0.0/22 and pressing enter should open it
    const target = answer?.actions[0].href ?? (results[0] && `/tools/${results[0].slug}/`)
    if (target) router.push(target)
  }

  return (
    <div>
      <section className="max-w-3xl pt-2 pb-10 sm:pt-8 sm:pb-14">
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-[2.75rem] sm:leading-[1.08]">
          Look up any host, address or network
        </h1>
        <p className="text-muted-foreground mt-3 max-w-2xl text-pretty sm:text-lg">
          Ping it from cities around the world, read its DNS, certificate, routing and mail records,
          or plan the subnet it lives in. Free, no account, no ads.
        </p>

        <form onSubmit={onSubmit} role="search" className="mt-6">
          <label htmlFor={SEARCH_ID} className="sr-only">
            Enter a domain, IP address, AS number, CIDR block or MAC address, or search{" "}
            {tools.length} tools
          </label>
          <div className="border-input bg-card focus-within:border-ring focus-within:ring-ring flex h-14 items-center gap-2 rounded-lg border pr-2 pl-4 focus-within:ring-2">
            <Search className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
            <input
              id={SEARCH_ID}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="example.com"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              className="placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent font-mono text-base outline-none"
            />
            <Button type="submit" className="h-10 px-5">
              Look up
            </Button>
          </div>
        </form>

        {!searching && (
          <ul className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-1" aria-label="Examples">
            {EXAMPLES.map((example) => (
              <li key={example}>
                <button
                  type="button"
                  onClick={() => {
                    setQuery(example)
                    document.getElementById(SEARCH_ID)?.focus()
                  }}
                  className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring min-h-7 rounded-md px-2 font-mono text-[0.8125rem] outline-none focus-visible:ring-2"
                >
                  {example}
                </button>
              </li>
            ))}
          </ul>
        )}

        {answer && <AnswerPanel answer={answer} />}
      </section>

      {searching ? (
        <section aria-label="Matching tools">
          <p className="text-muted-foreground border-b pb-2 text-sm" aria-live="polite">
            {results.length === 0
              ? answer
                ? "No tool has that in its name."
                : `Nothing matches "${query.trim()}". Try a host, an address, or a word like dns, vlan or hash.`
              : `${results.length} matching ${results.length === 1 ? "tool" : "tools"}`}
          </p>
          <div className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
            {results.map((tool) => (
              <ToolRow key={tool.slug} tool={tool} />
            ))}
          </div>
        </section>
      ) : (
        <>
          {recents.length > 0 && (
            <section aria-labelledby="recent" className="pb-10">
              <h2 id="recent" className="border-foreground border-b pb-2 text-lg font-semibold">
                Pick up where you left off
              </h2>
              <ul className="flex flex-wrap gap-x-6 pt-1">
                {recents.map((recent) => (
                  <li key={recent.tool.slug}>
                    <AppLink
                      href={resumeHref(recent)}
                      className={`hover:text-link inline-flex min-h-9 items-center gap-1.5 text-sm underline-offset-4 hover:underline ${linkFocus}`}
                    >
                      {recent.tool.title}
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </AppLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {categories.map((category) => (
            <section
              key={category.id}
              id={category.id}
              aria-labelledby={`${category.id}-title`}
              className="scroll-mt-6 pb-10"
            >
              <div className="border-foreground flex flex-wrap items-baseline justify-between gap-x-6 border-b pb-2">
                <h2 id={`${category.id}-title`} className="text-lg font-semibold">
                  {category.label}
                </h2>
                <p className="text-muted-foreground text-sm">{category.description}</p>
              </div>
              <div className="grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
                {getToolsByCategory(category.id).map((tool) => (
                  <ToolRow key={tool.slug} tool={tool} />
                ))}
              </div>
            </section>
          ))}

          <p className="text-muted-foreground max-w-2xl pb-6 text-sm text-pretty">
            {offlineToolCount()} of the {tools.length} tools run entirely in this tab and never send
            what you type. The rest call public measurement and registry services straight from your
            browser, and each one names them before it does.
          </p>
        </>
      )}
    </div>
  )
}
