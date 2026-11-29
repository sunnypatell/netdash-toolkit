"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Command } from "cmdk"
import {
  BookOpen,
  Clock,
  Cloud,
  CornerDownLeft,
  FolderOpen,
  Home,
  Info,
  Pin,
  Search,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import {
  categories,
  categoryLabelOf,
  getToolBySlug,
  isOffline,
  searchTools,
  tools,
  type ToolDefinition,
} from "@/lib/tool-registry"
import { resumeHref } from "@/lib/tool-memory"
import { useToolMemory } from "@/components/use-tool-memory"
import { useQuickAnswer } from "@/components/use-quick-answer"

const OPEN_EVENT = "netdash:open-command-palette"

// lets the header button open the palette without threading state through the shell
export function openCommandPalette() {
  document.dispatchEvent(new CustomEvent(OPEN_EVENT))
}

// after mount, never during render: the server has no navigator and a hardcoded "Ctrl" is wrong for half the audience
export function useShortcutKey() {
  const [key, setKey] = useState("Ctrl")
  useEffect(() => {
    const platform = navigator.platform || navigator.userAgent
    if (/Mac|iPhone|iPad|iPod/i.test(platform)) setKey("⌘")
  }, [])
  return key
}

// the shortcut is the whole point, so it is stated in plain text rather than living only in a tooltip
export function ShortcutHint({ className }: { className?: string }) {
  const key = useShortcutKey()
  return (
    <span className={className}>
      Press{" "}
      <kbd className="bg-muted text-foreground rounded border px-1 py-px text-[0.625rem] font-medium">
        {key}
      </kbd>
      <kbd className="bg-muted text-foreground ml-0.5 rounded border px-1 py-px text-[0.625rem] font-medium">
        K
      </kbd>{" "}
      anywhere
    </span>
  )
}

// external: the docs are static astro output under public/, so the router has never heard of them
const pages: Array<{ href: string; label: string; icon: LucideIcon; external?: boolean }> = [
  { href: "/", label: "Dashboard", icon: Home },
  { href: "/projects", label: "Projects", icon: FolderOpen },
  { href: "/about", label: "About", icon: Info },
  { href: "/docs/", label: "Docs", icon: BookOpen, external: true },
]

const groupClass =
  "text-muted-foreground [&_[cmdk-group-heading]]:bg-popover [&_[cmdk-group-heading]]:sticky [&_[cmdk-group-heading]]:top-0 [&_[cmdk-group-heading]]:z-10 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium"

// 48 tools reachable only by scrolling a category tree, and search existed on exactly one route
export function CommandPalette() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const { recents, pins } = useToolMemory()

  useEffect(() => {
    // sc 2.1.4: a bare "/" met none of the three exceptions and was dropped; cmd/ctrl+k uses a modifier
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    const onOpenRequest = () => setOpen(true)
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener(OPEN_EVENT, onOpenRequest)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener(OPEN_EVENT, onOpenRequest)
    }
  }, [])

  useEffect(() => {
    if (open) setQuery("")
  }, [open])

  const results = useMemo(() => (query.trim() ? searchTools(query) : []), [query])
  const answer = useQuickAnswer(query)

  const go = useCallback(
    (tool: ToolDefinition, href = `/tools/${tool.slug}/`) => {
      setOpen(false)
      router.push(href)
    },
    [router]
  )

  const goTo = useCallback(
    (href: string, external?: boolean) => {
      setOpen(false)
      if (external) window.location.href = href
      else router.push(href)
    },
    [router]
  )

  const pageMatches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return pages.filter((p) => p.label.toLowerCase().includes(q))
  }, [query])

  return (
    <Command.Dialog
      open={open}
      onOpenChange={setOpen}
      label="Search tools"
      // cmdk does its own filtering; ours is ranked, so turn theirs off
      shouldFilter={false}
      className="bg-background/80 fixed inset-0 z-[100] backdrop-blur-sm"
    >
      <div className="bg-popover text-popover-foreground border-border mx-auto mt-[10vh] flex max-h-[80vh] w-[92vw] max-w-xl flex-col overflow-hidden rounded-xl border shadow-2xl">
        <div className="border-border flex items-center gap-2 border-b px-3">
          <Search className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          <Command.Input
            value={query}
            onValueChange={setQuery}
            placeholder={`Search ${tools.length} tools...`}
            className="placeholder:text-muted-foreground h-12 w-full bg-transparent text-sm outline-none"
          />
          <kbd className="text-muted-foreground hidden shrink-0 rounded border px-1.5 py-0.5 text-[0.625rem] sm:inline">
            esc
          </kbd>
        </div>

        <Command.List className="scrollbar-slim min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2">
          <Command.Empty className="px-3 py-8 text-center">
            <p className="text-foreground text-sm font-medium">
              No tool matches &quot;{query}&quot;
            </p>
            <p className="text-muted-foreground mx-auto mt-1 max-w-xs text-xs leading-relaxed">
              Names, descriptions and keywords are all searched, so cidr, vlsm, mtu, doh and oui
              each resolve.
            </p>
          </Command.Empty>

          {/* a pasted address opens its tool with the input filled in, ahead of any name match */}
          {answer && (
            <Command.Group heading={answer.title} className={groupClass}>
              {answer.actions.map((action) => {
                const tool = getToolBySlug(action.slug)
                if (!tool) return null
                const Icon = tool.icon
                return (
                  <Command.Item
                    key={action.slug}
                    value={`answer:${action.slug}`}
                    onSelect={() => go(tool, action.href)}
                    className="data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm"
                  >
                    <Icon className="size-4 shrink-0 opacity-70" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{action.label}</span>
                  </Command.Item>
                )
              })}
            </Command.Group>
          )}

          {!query.trim() && pins.length > 0 && (
            <Command.Group heading="Pinned" className={groupClass}>
              {pins.map((tool) => (
                <PaletteItem key={tool.slug} group="pinned" tool={tool} onSelect={go} icon={Pin} />
              ))}
            </Command.Group>
          )}

          {!query.trim() && recents.length > 0 && (
            <Command.Group heading="Recent" className={groupClass}>
              {recents.map((recent) => (
                <PaletteItem
                  key={recent.tool.slug}
                  group="recent"
                  tool={recent.tool}
                  onSelect={(tool) => go(tool, resumeHref(recent))}
                  icon={Clock}
                />
              ))}
            </Command.Group>
          )}

          {pageMatches.length > 0 && (
            <Command.Group heading="Pages" className={groupClass}>
              {pageMatches.map((page) => {
                const Icon = page.icon
                return (
                  <Command.Item
                    key={page.href}
                    value={page.href}
                    onSelect={() => goTo(page.href, page.external)}
                    className="data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm"
                  >
                    <Icon className="size-4 shrink-0 opacity-70" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{page.label}</span>
                  </Command.Item>
                )
              })}
            </Command.Group>
          )}

          {!query.trim() &&
            categories.map((category) => {
              const inCategory = tools.filter((t) => t.category === category.id)
              if (inCategory.length === 0) return null
              return (
                <Command.Group
                  key={category.id}
                  heading={`${category.label} (${inCategory.length})`}
                  className={groupClass}
                >
                  {inCategory.map((tool) => (
                    <PaletteItem key={tool.slug} group="tool" tool={tool} onSelect={go} />
                  ))}
                </Command.Group>
              )
            })}

          {query.trim() &&
            results.map((tool) => (
              <PaletteItem key={tool.slug} group="tool" tool={tool} onSelect={go} showCategory />
            ))}
        </Command.List>

        {/* a palette that never states its own keys stays a power feature */}
        <div className="border-border text-muted-foreground hidden shrink-0 items-center gap-4 border-t px-3 py-2 text-[0.6875rem] sm:flex">
          <span className="flex items-center gap-1">
            <kbd className="bg-muted rounded border px-1 py-px">&uarr;</kbd>
            <kbd className="bg-muted rounded border px-1 py-px">&darr;</kbd>
            to move
          </span>
          <span className="flex items-center gap-1">
            <kbd className="bg-muted rounded border px-1 py-px">&crarr;</kbd>
            to open
          </span>
          <span className="tabular ml-auto">
            {query.trim() ? results.length : tools.length} tools
          </span>
        </div>
      </div>
    </Command.Dialog>
  )
}

function PaletteItem({
  group,
  tool,
  onSelect,
  icon,
  showCategory,
}: {
  // cmdk selects by value, so a recent tool listed again under its category must not share one
  group: "pinned" | "recent" | "tool"
  tool: ToolDefinition
  onSelect: (tool: ToolDefinition) => void
  icon?: LucideIcon
  showCategory?: boolean
}) {
  const Icon = icon ?? tool.icon
  return (
    <Command.Item
      value={`${group}:${tool.slug}`}
      onSelect={() => onSelect(tool)}
      className="data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground group flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm"
    >
      <Icon className="size-4 shrink-0 opacity-70" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{tool.label}</span>
      {!isOffline(tool) && (
        <span className="text-warning flex shrink-0 items-center gap-1 text-[0.6875rem] group-data-[selected=true]:text-current">
          <Cloud className="size-3" aria-hidden="true" />
          {/* sr-only, not hidden: display:none would drop the privacy signal from the name below 640px */}
          <span className="sr-only sm:not-sr-only">Sends data</span>
        </span>
      )}
      {/* text never rides on opacity here: a faded label on the selected emerald row drops under 4.5:1 */}
      {showCategory && (
        <span className="text-muted-foreground shrink-0 text-xs group-data-[selected=true]:text-current">
          {categoryLabelOf(tool)}
        </span>
      )}
      <CornerDownLeft
        className="hidden size-3 shrink-0 opacity-0 group-data-[selected=true]:opacity-70 sm:block"
        aria-hidden="true"
      />
    </Command.Item>
  )
}
