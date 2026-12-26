"use client"

import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import { Loader2, PanelLeft, Search } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { openCommandPalette, useShortcutKey } from "@/components/command-palette"
import { BrandMark } from "@/components/icons/brand-mark"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { SITE_NAME } from "@/lib/site"
import { cn } from "@/lib/utils"

// the only firebase pull in the shell, kept off first load; the fallback matches the menu's own pending state so nothing shifts
const UserMenu = dynamic(() => import("@/components/ui/user-menu").then((m) => m.UserMenu), {
  ssr: false,
  loading: () => (
    <Button variant="ghost" size="sm" disabled aria-hidden="true">
      <Loader2 className="size-4 animate-spin" />
    </Button>
  ),
})

interface HeaderProps {
  onToggleNav: () => void
  navOpen: boolean
  // the sidebar carries the brand whenever it is visible
  showBrand: boolean
}

export function Header({ onToggleNav, navOpen, showBrand }: HeaderProps) {
  const shortcutKey = useShortcutKey()
  // the home page is a search box already
  const isHome = usePathname() === "/"

  return (
    <header className="bg-background flex h-14 shrink-0 items-center gap-1 border-b px-1.5 sm:gap-2 sm:px-4">
      <Button
        variant="ghost"
        size="icon"
        onClick={onToggleNav}
        aria-label="Toggle navigation menu"
        aria-expanded={navOpen}
        className="size-11 lg:size-9"
      >
        <PanelLeft aria-hidden="true" />
      </Button>
      <AppLink
        href="/"
        aria-label={SITE_NAME}
        data-brand=""
        className={cn(
          "focus-visible:ring-ring flex min-h-11 items-center gap-2 rounded-md px-1 outline-none focus-visible:ring-2 lg:min-h-9",
          !showBrand && "lg:hidden"
        )}
      >
        <BrandMark className="h-5 w-auto" />
        <span className={cn("font-semibold tracking-tight", !isHome && "hidden sm:inline")}>
          NetDash
        </span>
      </AppLink>

      {isHome ? (
        <div className="flex-1" />
      ) : (
        <button
          type="button"
          onClick={openCommandPalette}
          aria-keyshortcuts="Meta+K Control+K"
          className="border-input text-muted-foreground hover:border-foreground focus-visible:ring-ring mx-auto flex h-11 w-full max-w-xl items-center gap-2 overflow-hidden rounded-md border px-3 text-sm outline-none focus-visible:ring-2 lg:h-9"
        >
          <Search className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-left">
            Search<span className="hidden sm:inline"> tools or look something up</span>
          </span>
          <kbd aria-hidden="true" className="hidden shrink-0 text-xs sm:inline">
            {shortcutKey} K
          </kbd>
        </button>
      )}

      <div className="flex shrink-0 items-center gap-1">
        <UserMenu />
        <ThemeToggle />
      </div>
    </header>
  )
}
