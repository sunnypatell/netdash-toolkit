"use client"

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { usePathname } from "next/navigation"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { OmniAnswer, OmniField, OmniResults } from "@/components/omnibox"
import { useOmnibox, usePages } from "@/components/use-omnibox"
import { isSlashPress } from "@/components/use-slash-key"
import { useToolMemory } from "@/components/use-tool-memory"
import { toolItem, type OmniGroup } from "@/lib/omnibox"
import { recentInput, resumeHref } from "@/lib/tool-memory"
import { categories, getToolsByCategory } from "@/lib/tool-registry"

const OPEN_EVENT = "netdash:open-command-palette"

let field: HTMLInputElement | null = null

// the home page has the box in it already, so search goes there instead of covering it with another
export function setSearchField(input: HTMLInputElement | null) {
  field = input
}

function focusSearchField(): boolean {
  // a dialog keeps focus to itself, so the page behind it cannot be typed into
  if (!field || document.querySelector('[role="dialog"], [role="alertdialog"]')) return false
  field.focus()
  field.select()
  return true
}

// the header button and the desktop menu ask for search without knowing where it is
export function openCommandPalette() {
  document.dispatchEvent(new CustomEvent(OPEN_EVENT))
}

const never = () => () => {}
const isApple = () => /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)

export function useShortcutKey(): string {
  return useSyncExternalStore(never, isApple, () => false) ? "\u2318" : "Ctrl"
}

export function CommandPalette() {
  const [open, setOpen] = useState(false)
  // radix returns focus to its own trigger and this dialog has none
  const openedFrom = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const show = () => {
      if (focusSearchField()) return
      openedFrom.current = document.activeElement as HTMLElement | null
      setOpen(true)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const combo = event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)
      if (combo && open) {
        event.preventDefault()
        setOpen(false)
      } else if (combo || isSlashPress(event)) {
        event.preventDefault()
        show()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener(OPEN_EVENT, show)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener(OPEN_EVENT, show)
    }
  }, [open])

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (openedFrom.current?.isConnected) openedFrom.current.focus()
          }}
          className="bg-popover text-popover-foreground fixed inset-0 z-50 flex flex-col overflow-hidden outline-none sm:inset-x-4 sm:top-[10vh] sm:bottom-auto sm:mx-auto sm:h-[min(38rem,80vh)] sm:max-w-2xl sm:rounded-lg sm:border sm:shadow-lg"
        >
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <PaletteBody onLeave={() => setOpen(false)} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function useIdleGroups(): OmniGroup[] {
  const { pins, recents } = useToolMemory()
  const pages = usePages()
  const path = usePathname()
  return useMemo(
    () =>
      [
        { id: "pinned", label: "Pinned", items: pins.map((tool) => toolItem(tool, "pinned")) },
        {
          id: "recent",
          label: "Recent",
          // the page you are on is no place to go
          items: recents
            .filter((recent) => !path?.startsWith(`/tools/${recent.tool.slug}`))
            .map((recent) => ({
              ...toolItem(recent.tool, "recent"),
              detail: recentInput(recent) ?? recent.tool.description,
              href: resumeHref(recent),
            })),
        },
        ...categories.map((category) => ({
          id: category.id,
          label: category.label,
          items: getToolsByCategory(category.id).map((tool) => toolItem(tool)),
        })),
        { id: "pages", label: "Pages and settings", items: pages },
      ].filter((group) => group.items.length > 0),
    [pins, recents, pages, path]
  )
}

function PaletteBody({ onLeave }: { onLeave: () => void }) {
  const omni = useOmnibox({ idle: useIdleGroups(), onLeave })
  return (
    <>
      <OmniField omni={omni} className="h-14 shrink-0 border-b">
        <DialogPrimitive.Close className="text-muted-foreground hover:text-foreground focus-visible:ring-ring min-h-11 shrink-0 rounded-md px-2.5 text-sm outline-none focus-visible:ring-2 sm:min-h-9">
          Close
        </DialogPrimitive.Close>
      </OmniField>
      <div className="scrollbar-slim min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
        <OmniAnswer omni={omni} compact />
        <OmniResults omni={omni} className="px-1.5" />
      </div>
      <p className="text-muted-foreground hidden shrink-0 border-t px-4 py-2 text-xs sm:block">
        Arrow keys to move, Enter to open, Esc to close
      </p>
    </>
  )
}
