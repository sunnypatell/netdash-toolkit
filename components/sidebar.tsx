"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { ChevronRight, X } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { BrandMark } from "@/components/icons/brand-mark"
import { Button } from "@/components/ui/button"
import { useNavState } from "@/components/use-nav-state"
import { useToolMemory } from "@/components/use-tool-memory"
import { setGroupOpen } from "@/lib/nav-state"
import { categories, getToolBySlug, getToolsByCategory } from "@/lib/tool-registry"
import { cn } from "@/lib/utils"

interface SidebarProps {
  // "drawer" renders inside the mobile radix dialog, which owns positioning and dismissal
  variant?: "desktop" | "drawer"
  onNavigate?: () => void
}

// the docs are static astro output under public/, not a next route, so this must be a real navigation
const DOCS_URL = "/docs/"

export function Sidebar({ variant = "desktop", onNavigate }: SidebarProps) {
  const isDrawer = variant === "drawer"
  // trailingSlash:true means exported pages carry one, so compare with it stripped
  const path = usePathname()?.replace(/\/$/, "") || "/"
  const { open: opened } = useNavState()
  const { pins } = useToolMemory()
  // the group you are in opens by itself; closing it holds until you go somewhere else
  const [closedAt, setClosedAt] = useState<string | null>(null)
  const nav = useRef<HTMLElement>(null)
  const here = path.startsWith("/tools/") ? getToolBySlug(path.slice(7))?.category : undefined

  useEffect(() => {
    nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" })
  }, [path])

  const rowClass = (active: boolean) =>
    cn(
      "focus-visible:ring-ring flex items-center rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset",
      isDrawer ? "min-h-11" : "min-h-8",
      active ? "bg-foreground/10 font-semibold" : "hover:bg-foreground/5"
    )

  const row = (href: string, label: string, current = path === href.replace(/(.)\/$/, "$1")) => (
    <AppLink
      key={href}
      href={href}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      className={rowClass(current)}
    >
      {label}
    </AppLink>
  )

  const toggle = (id: string, open: boolean) => {
    if (id === here) setClosedAt(open ? path : null)
    setGroupOpen(id, !open)
  }

  return (
    <div
      className={cn(
        "bg-sidebar border-sidebar-border flex h-full flex-col border-r",
        isDrawer ? "w-[min(18rem,85vw)]" : "w-60"
      )}
    >
      <div className="flex h-14 shrink-0 items-center justify-between pr-2 pl-3">
        <AppLink
          href="/"
          onClick={onNavigate}
          className="focus-visible:ring-ring flex min-h-9 items-center gap-2.5 rounded-md px-1.5 outline-none focus-visible:ring-2"
        >
          <BrandMark className="h-5 w-auto" />
          <span className="font-semibold tracking-tight">NetDash</span>
        </AppLink>
        {isDrawer && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onNavigate}
            aria-label="Close navigation menu"
            className="size-11"
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </div>

      <nav
        ref={nav}
        aria-label="Main navigation"
        className="scrollbar-slim min-h-0 flex-1 overflow-y-auto px-2 pb-4"
      >
        {row("/", "All tools")}
        {row("/projects/", "Projects")}

        <div data-nav-pins="">
          {pins.length > 0 && (
            <div role="group" aria-label="Pinned tools" className="pt-3">
              <p className="text-muted-foreground flex h-7 items-center px-2.5 text-xs font-medium">
                Pinned
              </p>
              {/* the tool's own row below is the one marked as current */}
              {pins.map((tool) => row(`/tools/${tool.slug}/`, tool.label, false))}
            </div>
          )}
        </div>

        <div className="space-y-0.5 pt-3">
          {categories.map((category) => {
            const list = getToolsByCategory(category.id)
            const isHere = category.id === here
            const open = isHere ? closedAt !== path : opened.includes(category.id)
            const panelId = `nav-${variant}-${category.id}`
            return (
              <div key={category.id}>
                <button
                  type="button"
                  onClick={() => toggle(category.id, open)}
                  aria-expanded={open}
                  aria-controls={panelId}
                  className={cn(
                    "text-muted-foreground hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-1.5 rounded-md px-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset",
                    isDrawer ? "min-h-11" : "min-h-8"
                  )}
                >
                  <span className="min-w-0 flex-1 text-left">{category.label}</span>
                  <span className="tabular text-xs font-normal">
                    {list.length}
                    <span className="sr-only"> tools</span>
                  </span>
                  <ChevronRight
                    className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
                    aria-hidden="true"
                  />
                </button>
                {/* shut, it still shows where you are */}
                {isHere &&
                  !open &&
                  list
                    .filter((tool) => path === `/tools/${tool.slug}`)
                    .map((tool) => row(`/tools/${tool.slug}/`, tool.label))}
                <div
                  id={panelId}
                  data-nav-group={isDrawer ? undefined : category.id}
                  data-open={open}
                  className="pb-2 data-[open=false]:hidden"
                >
                  {list.map((tool) => row(`/tools/${tool.slug}/`, tool.label))}
                </div>
              </div>
            )
          })}
        </div>
      </nav>

      <div className="border-sidebar-border shrink-0 border-t p-2">
        <a href={DOCS_URL} className={rowClass(false)}>
          Docs
        </a>
        {row("/about/", "About and changelog")}
      </div>
    </div>
  )
}
