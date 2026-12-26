"use client"

import { useIsElectron } from "@/components/use-is-electron"
import { serviceFor } from "@/lib/net/services"
import type { ToolRuntime } from "@/lib/registry/types"
import { isOffline, type ToolDefinition } from "@/lib/tool-registry"

const NAMED = 2

const WHEN = {
  run: "when you run it",
  link: "when you run it or open a link to a result",
  open: "as soon as this page opens",
}

const noteClass = "text-muted-foreground max-w-3xl text-xs text-pretty"

function namesOf(hosts: readonly string[]): string {
  const names = [...new Set(hosts.map((host) => serviceFor(host)?.name ?? host))]
  // one more by name costs no more room than "1 more"
  if (names.length <= NAMED + 1)
    return new Intl.ListFormat("en-GB", { type: "conjunction" }).format(names)
  return `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more services`
}

function whatLeaves({ starts, sends, thirdParty = [] }: ToolRuntime, desktop: boolean): string {
  const who = desktop ? "This app" : "Your browser"
  const what = sends ?? "what you enter"
  return `${who} sends ${what} straight to ${namesOf(thirdParty)} ${WHEN[starts ?? "run"]}`
}

// under the title, so where the input goes is read before anything is sent. text and a native
// disclosure, not a tooltip: hover-only disclosure fails wcag 1.4.13 for touch and keyboard
export function RuntimeDisclosure({ tool }: { tool: ToolDefinition }) {
  const desktop = useIsElectron()
  const { runtime } = tool
  const extras = runtime?.desktopOnly ?? []
  const desktopNote =
    extras.length > 0 && !desktop ? `The desktop app adds ${extras.join(", ")}.` : null

  if (!runtime || isOffline(tool)) {
    const here = desktop
      ? runtime?.desktopTarget
        ? "Runs on this device. Only its network test leaves it, and only for the host you name."
        : "Runs on this device. No outside service sees what you enter."
      : "Runs in this tab. Nothing you enter is sent."
    return (
      <p className={noteClass}>
        {here} {desktopNote}
      </p>
    )
  }

  return (
    <details className={noteClass}>
      <summary className="focus-visible:ring-ring hover:text-foreground w-fit cursor-pointer rounded-sm py-1 outline-none focus-visible:ring-2">
        {(desktop && runtime.onDesktop) || whatLeaves(runtime, desktop)}
      </summary>
      <ul className="space-y-1 py-1 pl-4">
        {(runtime.thirdParty ?? []).map((host) => {
          const service = serviceFor(host)
          return (
            <li key={host}>
              <span className="text-foreground">{host}</span>
              {service && `: ${service.name}, ${service.purpose}. It gets ${service.receives}.`}
            </li>
          )
        })}
      </ul>
      <p className="pb-1 pl-4">
        No NetDash server sits in between, and none keeps a copy. {desktopNote}
      </p>
    </details>
  )
}
