"use client"

import { useEffect, useMemo, useState } from "react"
import { usePathname } from "next/navigation"
import { ChevronRight, X } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { BrandMark } from "@/components/icons/brand-mark"
import { Button } from "@/components/ui/button"
import { useToolMemory } from "@/components/use-tool-memory"
import { cn } from "@/lib/utils"
import { categories, getToolsByCategory, tools, type ToolCategory } from "@/lib/tool-registry"

interface SidebarProps {
  // "drawer" renders inside the mobile radix dialog, which owns positioning and dismissal
  variant?: "desktop" | "drawer"
  onNavigate?: () => void
}

// the docs are static astro output under public/, not a next route, so this must be a real navigation
const DOCS_URL = "/docs/"
const GROUPS_KEY = "netdash-nav-closed"

const rowClass = (active: boolean) =>
  cn(
    "focus-visible:ring-ring flex min-h-8 items-center rounded-md px-2.5 py-1 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset",
    active
      ? "bg-foreground/10 text-foreground font-semibold"
      : "text-foreground/85 hover:bg-foreground/5 hover:text-foreground"
  )

// stores what was closed, not what was open: a new category then shows up for returning visitors
function useClosedGroups() {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "[]")
      if (Array.isArray(ids))
        setClosed(new Set(ids.filter((v): v is string => typeof v === "string")))
    } catch {
      // blocked storage just means every group starts open
    }
  }, [])

  const toggle = (id: string) =>
    setClosed((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      try {
        localStorage.setItem(GROUPS_KEY, JSON.stringify([...next]))
      } catch {
        // persistence is a nicety; never let it break the click
      }
      return next
    })

  return { closed, toggle }
}

export function Sidebar({ variant = "desktop", onNavigate }: SidebarProps) {
  const isDrawer = variant === "drawer"
  // trailingSlash:true means exported pages carry one, so compare with it stripped
  const path = usePathname()?.replace(/\/$/, "") || "/"
  const { closed, toggle } = useClosedGroups()
  const { pins } = useToolMemory()

  const activeCategory = useMemo<ToolCategory | null>(
    () => tools.find((t) => path === `/tools/${t.slug}`)?.category ?? null,
    [path]
  )

  const row = (href: string, label: string) => {
    const active = path === href
    return (
      <AppLink
        key={href}
        href={href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={rowClass(active)}
      >
        {label}
      </AppLink>
    )
  }

  return (
    <div
      className={cn(
        "bg-sidebar border-sidebar-border flex h-full flex-col border-r",
        isDrawer ? "w-72" : "w-60"
      )}
    >
      <div className="flex h-14 shrink-0 items-center justify-between pr-2 pl-4">
        <AppLink
          href="/"
          onClick={onNavigate}
          className="focus-visible:ring-ring flex items-center gap-2.5 rounded-md py-1 pr-2 outline-none focus-visible:ring-2"
        >
          <BrandMark className="h-5 w-auto" />
          <span className="text-base font-semibold tracking-tight">NetDash</span>
        </AppLink>
        {isDrawer && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onNavigate}
            aria-label="Close navigation menu"
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>

      <nav
        aria-label="Main navigation"
        className="scrollbar-slim min-h-0 flex-1 overflow-y-auto px-2 pb-4"
      >
        {row("/", "Home")}
        {row("/projects", "Projects")}

        {pins.length > 0 && (
          <div role="group" aria-label="Pinned tools" className="mt-3">
            <p className="text-muted-foreground px-2.5 py-1 text-xs font-medium">Pinned</p>
            {pins.map((tool) => (
              <AppLink
                key={tool.slug}
                href={`/tools/${tool.slug}`}
                onClick={onNavigate}
                className={rowClass(false)}
              >
                {tool.label}
              </AppLink>
            ))}
          </div>
        )}

        {categories.map((category) => {
          // the page you are on always shows in the tree, whatever was closed earlier
          const open = !closed.has(category.id) || activeCategory === category.id
          const panelId = `nav-${variant}-${category.id}`
          return (
            <div key={category.id} className="mt-3">
              <button
                type="button"
                onClick={() => toggle(category.id)}
                aria-expanded={open}
                aria-controls={panelId}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex min-h-7 w-full items-center justify-between rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset"
              >
                {category.label}
                <ChevronRight
                  className={cn("size-3.5 transition-transform", open && "rotate-90")}
                  aria-hidden="true"
                />
              </button>
              <div id={panelId} hidden={!open}>
                {getToolsByCategory(category.id).map((tool) =>
                  row(`/tools/${tool.slug}`, tool.label)
                )}
              </div>
            </div>
          )
        })}
      </nav>

      <div className="border-sidebar-border shrink-0 border-t p-2">
        <a href={DOCS_URL} className={rowClass(false)}>
          Docs
        </a>
        {row("/about", "About and changelog")}
      </div>
    </div>
  )
}
