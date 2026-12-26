import type { ReactNode } from "react"
import { AppShell } from "@/components/app-shell"
import { CommandPalette } from "@/components/command-palette"
import { NAV_BOOT } from "@/lib/nav-state"

// route group: everything except /auth/* renders inside the app chrome
export default function ShellLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: NAV_BOOT }} />
      <AppShell>{children}</AppShell>
      {/* mounted in the layout so search works on every route */}
      <CommandPalette />
    </>
  )
}
