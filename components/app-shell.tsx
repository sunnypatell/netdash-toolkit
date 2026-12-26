"use client"

import { useCallback, useRef, useState, useSyncExternalStore } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { Footer } from "@/components/footer"
import { Header } from "@/components/header"
import { Sidebar } from "@/components/sidebar"
import { useJumpLinks } from "@/components/use-jump-links"
import { useNavHandover, useNavState } from "@/components/use-nav-state"
import { setNavHidden } from "@/lib/nav-state"
import { cn } from "@/lib/utils"

const DESKTOP = "(min-width: 1024px)"

function subscribeWidth(onChange: () => void) {
  const query = window.matchMedia(DESKTOP)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

export function AppShell({ children }: { children: React.ReactNode }) {
  // a mount decision, not a css one: a css-hidden radix dialog still traps focus and locks body scroll
  const isDesktop = useSyncExternalStore(
    subscribeWidth,
    () => window.matchMedia(DESKTOP).matches,
    () => false
  )
  const { hidden } = useNavState()
  useNavHandover()
  useJumpLinks()
  const [drawerOpen, setDrawerOpen] = useState(false)
  // radix restores focus to its own trigger and this dialog has none
  const openedFrom = useRef<HTMLElement | null>(null)

  const setDrawer = useCallback((open: boolean) => {
    if (open) openedFrom.current = document.activeElement as HTMLElement | null
    setDrawerOpen(open)
  }, [])

  const toggleNav = () => {
    if (isDesktop) setNavHidden(!hidden)
    else setDrawer(!drawerOpen)
  }

  return (
    <div className="bg-background flex h-dvh">
      {/* skip link for keyboard navigation (wcag 2.4.1) */}
      <a
        href="#main-content"
        className="bg-primary text-primary-foreground focus:ring-ring focus:ring-offset-background sr-only text-sm font-medium focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-md focus:px-4 focus:py-2 focus:ring-2 focus:ring-offset-2 focus:outline-none"
      >
        Skip to main content
      </a>

      <div data-nav="desktop" className={cn("hidden shrink-0", !hidden && "lg:block")}>
        <Sidebar />
      </div>

      {!isDesktop && (
        <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawer}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-40 bg-black/50" />
            <DialogPrimitive.Content
              aria-modal="true"
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                if (!openedFrom.current?.isConnected) return
                event.preventDefault()
                openedFrom.current.focus()
              }}
              className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left fixed inset-y-0 left-0 z-50 shadow-lg duration-200 outline-none"
            >
              <DialogPrimitive.Title className="sr-only">Navigation menu</DialogPrimitive.Title>
              <Sidebar variant="drawer" onNavigate={() => setDrawer(false)} />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          onToggleNav={toggleNav}
          navOpen={isDesktop ? !hidden : drawerOpen}
          showBrand={hidden}
        />
        {/* the scroll container is the wrapper, not <main>: a <footer> nested in <main> gets no contentinfo landmark */}
        <div className="scrollbar-slim relative flex flex-1 flex-col overflow-auto">
          <main
            id="main-content"
            className="mx-auto w-full max-w-300 flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8"
            tabIndex={-1}
          >
            {children}
          </main>
          <Footer />
        </div>
      </div>
    </div>
  )
}
