import { ProbeNote } from "@/components/net/probe-note"
import { SourceNote } from "@/components/net/source-note"
import { relayName } from "@/lib/net/providers/http"
import type { HttpExchange, HttpTrace } from "@/lib/redirect-chain"

const RELAY_PAGE: Record<string, string> = {
  "api.hackertarget.com": "https://hackertarget.com/http-header-check/",
  "da.gd": "https://da.gd/help",
}

// who fetched this, from where, and how far to trust it
export function SourceLine({
  trace,
  hop,
  at,
}: {
  trace: HttpTrace
  hop: HttpExchange
  at: number | null
}) {
  if (hop.via === "paste") {
    return (
      <p className="text-muted-foreground text-xs">
        Read from the text you pasted, on this device. Nothing was sent.
      </p>
    )
  }
  if (hop.via === "device") {
    return <p className="text-muted-foreground text-xs">Asked directly from this device.</p>
  }
  if (hop.via === "relay" && hop.relay) {
    return (
      <SourceNote source={relayName(hop.relay)} href={RELAY_PAGE[hop.relay]} at={at ?? undefined}>
        {trace.relayReason} This service asked the site from its own server, so the answer cannot be
        checked against the site itself.
      </SourceNote>
    )
  }
  return (
    <div className="space-y-1">
      <p className="text-muted-foreground text-xs">
        Asked from {hop.probe?.place}, on {hop.probe?.network}.
        {trace.tests > 0 && ` Cost ${trace.tests} ${trace.tests === 1 ? "test" : "tests"}.`}
      </p>
      <ProbeNote measurementId={hop.measurementId} />
    </div>
  )
}
