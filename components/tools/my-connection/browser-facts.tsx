"use client"

import { useEffect, useState } from "react"
import { LoadingRows } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import { zoneGap, type Place } from "@/lib/net/providers/connection"
import { formatBytes } from "@/lib/format"
import { localTimeZone } from "@/lib/timezones"
import { parseUa, readClientHints, type UaClientHints } from "@/lib/ua-parse"

interface Row {
  label: string
  value: string
  why: string
}

interface ModernNavigator extends Navigator {
  deviceMemory?: number
  globalPrivacyControl?: boolean
  connection?: { effectiveType?: string; downlink?: number; saveData?: boolean }
}

interface Extras {
  hints: UaClientHints | null
  quota: number | null
}

const prefersQuery = (query: string) => window.matchMedia(query).matches

function graphicsCard(): string | null {
  try {
    const gl = document.createElement("canvas").getContext("webgl")
    if (!gl) return null
    const info = gl.getExtension("WEBGL_debug_renderer_info")
    const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
    gl.getExtension("WEBGL_lose_context")?.loseContext()
    return typeof name === "string" && name ? name : null
  } catch {
    return null
  }
}

const named = ({ name, version }: { name: string; version: string }) =>
  `${name} ${version}`.trim() || "Unknown"

function sentRows(): Row[] {
  const nav = navigator as ModernNavigator
  return [
    {
      label: "User agent",
      value: navigator.userAgent,
      why: "Names your browser and system, which also tells an attacker which bugs to try.",
    },
    {
      label: "Languages",
      value: navigator.languages.join(", ") || navigator.language,
      why: "An unusual list, or an unusual order, sets you apart.",
    },
    {
      label: "Do Not Track",
      value: navigator.doNotTrack === "1" ? "On" : "Off",
      why: "Sites are free to ignore it, and nearly all do.",
    },
    {
      label: "Global Privacy Control",
      value: nav.globalPrivacyControl ? "On" : "Off",
      why: "In California and some other states, sites must treat it as a request not to sell your data.",
    },
  ]
}

function readableRows({ hints, quota }: Extras, place: Place | null | undefined): Row[] {
  const nav = navigator as ModernNavigator
  const { browser, os } = parseUa(navigator.userAgent, hints ?? undefined)
  const zone = localTimeZone()
  const gap = zoneGap(zone, place?.timezone, Date.now())
  const link = nav.connection
  const taste = [
    prefersQuery("(prefers-color-scheme: dark)") ? "Dark theme" : "Light theme",
    prefersQuery("(prefers-reduced-motion: reduce)") && "reduced motion",
    prefersQuery("(prefers-contrast: more)") && "more contrast",
  ].filter(Boolean)
  const card = graphicsCard()
  // windows numbers its platform versions unlike its releases, so the number needs its own words
  const model = [
    hints?.model,
    hints?.platform,
    hints?.platformVersion && `platform version ${hints.platformVersion}`,
  ]
    .filter(Boolean)
    .join(", ")

  return [
    {
      label: "Browser",
      value: `${named(browser)} on ${named(os)}`,
      why: "Read from the user agent, and from the details Chromium adds when a script asks.",
    },
    {
      label: "Time zone",
      value: gap ? `${zone} (${gap.browser}), your address says ${gap.address}` : zone,
      why: gap
        ? "The two do not match, which is a common way to spot a VPN."
        : place?.timezone
          ? "It matches your address. A mismatch would hint at a VPN."
          : "Narrows down where you live, whatever your address says.",
    },
    {
      label: "Screen",
      value: `${screen.width} × ${screen.height}, ${Math.round(window.devicePixelRatio * 100)}% scale, window ${window.innerWidth} × ${window.innerHeight}`,
      why: "Screen size and scaling together are a strong part of a fingerprint.",
    },
    ...(card
      ? [
          {
            label: "Graphics",
            value: card,
            why: "Often the single most identifying value on this page.",
          },
        ]
      : []),
    {
      label: "Processor threads",
      value: navigator.hardwareConcurrency ? String(navigator.hardwareConcurrency) : "Not shared",
      why: "Separates laptops, phones and servers.",
    },
    {
      label: "Memory",
      value: nav.deviceMemory ? `About ${nav.deviceMemory} GB` : "Not shared",
      why: "Rounded by the browser so it identifies you less. Firefox and Safari keep it back.",
    },
    {
      label: "Touch",
      value: navigator.maxTouchPoints ? `${navigator.maxTouchPoints} points` : "None",
      why: "Gives away a phone or tablet that claims to be a desktop.",
    },
    ...(model
      ? [
          {
            label: "Model and system",
            value: model,
            why: "Chromium hands this over to any script that asks.",
          },
        ]
      : []),
    ...(link?.effectiveType
      ? [
          {
            label: "Connection",
            value: `${link.effectiveType} class${link.downlink ? `, about ${link.downlink} Mbps` : ""}${link.saveData ? ", data saver on" : ""}`,
            why: "A rough guess by the browser. It never says 5g and does not know your real speed.",
          },
        ]
      : []),
    {
      label: "Preferences",
      value: taste.join(", "),
      why: "Themes and accessibility settings are readable too.",
    },
    {
      label: "Storage",
      value: `${navigator.cookieEnabled ? "Cookies allowed" : "Cookies blocked"}${quota ? `, up to ${formatBytes(quota)} for this site` : ""}`,
      why: "Whatever a site stores here can recognise you next time. A small limit hints at a private window.",
    },
  ]
}

const asText = (rows: readonly Row[]) => rows.map((row) => `${row.label}: ${row.value}`).join("\n")

export default function BrowserFacts({ place }: { place?: Place | null }) {
  const [extras, setExtras] = useState<Extras | null>(null)

  useEffect(() => {
    let current = true
    const quota = navigator.storage?.estimate
      ? navigator.storage.estimate().then(
          (estimate) => estimate.quota ?? null,
          () => null
        )
      : Promise.resolve(null)
    void Promise.all([readClientHints(), quota]).then(([hints, bytes]) => {
      if (current) setExtras({ hints, quota: bytes })
    })
    return () => {
      current = false
    }
  }, [])

  if (!extras) return <LoadingRows rows={8} label="Reading what the browser shares" />
  const sent = sentRows()
  const readable = readableRows(extras, place)

  return (
    <Section
      title="What your browser gives away"
      description="Read on this device and sent nowhere. Each value is ordinary; together they can single out one browser among many, without a cookie."
      aside={<CopyButton value={asText([...sent, ...readable])} label="browser details" />}
    >
      <FactRows title="Sent with every request" rows={sent} />
      <FactRows title="Readable by any script on a page" rows={readable} />
    </Section>
  )
}

function FactRows({ title, rows }: { title: string; rows: readonly Row[] }) {
  return (
    <div className="pt-2">
      <h3 className="text-muted-foreground text-sm font-medium">{title}</h3>
      <dl className="divide-y">
        {rows.map((row) => (
          <div
            key={row.label}
            className="grid gap-x-6 gap-y-0.5 py-2.5 text-sm md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]"
          >
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="font-medium break-words">{row.value}</dd>
            <dd className="text-muted-foreground text-pretty">{row.why}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
