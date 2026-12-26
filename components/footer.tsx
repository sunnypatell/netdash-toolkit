"use client"

import { AppLink } from "@/components/app-link"
import { useIsElectron } from "@/components/use-is-electron"
import { REPO_URL, SITE_NAME } from "@/lib/site"

// the docs are an astro build copied into public/, so a Link would soft-navigate a page the router has never heard of
const DOCS_URL = "/docs/"
const RELEASES_URL = `${REPO_URL}/releases/latest`

const linkClass =
  "hover:text-foreground focus-visible:ring-ring focus-visible:ring-offset-background inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"

function External({ href, children, label }: { href: string; children: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={linkClass}
      aria-label={label}
    >
      {children}
    </a>
  )
}

// one line under every page: a tool's answer should not be followed by a portfolio block
export function Footer() {
  const desktop = useIsElectron()
  return (
    <footer className="border-border border-t">
      <div className="text-muted-foreground mx-auto flex w-full max-w-350 flex-col gap-2 px-3 py-4 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p>
          {SITE_NAME} is free and MIT licensed. Tools that send data name the host first, and cloud
          sync is opt-in.
        </p>
        <nav aria-label="Site links" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a href={DOCS_URL} className={linkClass}>
            Docs
          </a>
          <AppLink href="/about" className={linkClass}>
            About
          </AppLink>
          {!desktop && (
            <External
              href={RELEASES_URL}
              label="Desktop app downloads on GitHub (opens in new tab)"
            >
              Desktop app
            </External>
          )}
          <External href={REPO_URL} label={`${SITE_NAME} on GitHub (opens in new tab)`}>
            GitHub
          </External>
          <External
            href="https://www.sunnypatel.net/"
            label="Sunny Patel's portfolio (opens in new tab)"
          >
            Made by Sunny Patel
          </External>
        </nav>
      </div>
    </footer>
  )
}
