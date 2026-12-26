"use client"

import type { ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { useIsElectron } from "@/components/use-is-electron"
import { REPO_URL } from "@/lib/site"

const linkClass =
  "hover:text-foreground focus-visible:ring-ring focus-visible:ring-offset-background inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

const LEGAL = [
  ["/legal/terms/", "Terms"],
  ["/legal/privacy/", "Privacy"],
  ["/legal/acceptable-use/", "Acceptable use"],
  ["/legal/credits/", "Credits"],
] as const

export function Footer() {
  const desktop = useIsElectron()
  return (
    <footer className="border-t">
      <div className="text-muted-foreground mx-auto flex w-full max-w-300 flex-col gap-2 px-4 py-4 text-xs sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        <p className="text-pretty">
          Independent student project. No warranty. Only test systems you are allowed to test.
        </p>
        <nav aria-label="Site links" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {LEGAL.map(([href, label]) => (
            <AppLink key={href} href={href} className={linkClass}>
              {label}
            </AppLink>
          ))}
          {/* the docs are a separate static build the router does not know */}
          <a href="/docs/" className={linkClass}>
            Docs
          </a>
          {!desktop && <External href={`${REPO_URL}/releases/latest`}>Desktop app</External>}
          <External href={REPO_URL}>GitHub</External>
        </nav>
      </div>
    </footer>
  )
}
