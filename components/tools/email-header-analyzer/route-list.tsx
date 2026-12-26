import { Entity } from "@/components/net/entity"
import { Badge } from "@/components/ui/badge"
import type { Hop, HopTrust, Route } from "@/lib/email-headers"
import { formatDelay } from "@/lib/mail-delay"

const TRUST: Record<HopTrust, { label: string; why: string }> = {
  yours: { label: "Reliable", why: "written by the receiving mail system" },
  fits: {
    label: "Plausible",
    why: "written by the sending side, and it names the server the next hop saw",
  },
  unproven: { label: "Unproven", why: "written by the sending side, and nothing else confirms it" },
}

const clock = (time: number) => new Date(time).toISOString().slice(11, 19)
const day = (time: number) => new Date(time).toISOString().slice(0, 10)

export function RouteList({ route }: { route: Route }) {
  const { hops, handoff } = route
  const longest = Math.max(...hops.map((hop) => Math.max(0, hop.delay ?? 0)), 1)
  return (
    <ol className="divide-y" aria-label="Hops, oldest first">
      {hops.map((hop, index) => (
        <li
          key={index}
          className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 py-3 first:pt-0 md:grid-cols-[1.5rem_minmax(0,1fr)_16rem]"
        >
          <span className="text-muted-foreground tabular pt-0.5 font-mono text-xs">
            {index + 1}
          </span>
          <div className="min-w-0 space-y-1 text-sm">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono font-medium wrap-anywhere">
                {hop.by?.host ?? "Server not named"}
              </span>
              {index === handoff && <Badge variant="outline">Your side took over here</Badge>}
            </p>
            <p className="text-muted-foreground break-words">
              <Sender hop={hop} />
            </p>
            <p className="text-muted-foreground text-xs">
              <span className="text-foreground">{TRUST[hop.trust].label}:</span>{" "}
              {TRUST[hop.trust].why}
            </p>
          </div>
          <div className="col-start-2 min-w-0 space-y-1 md:col-start-3">
            <Delay hop={hop} first={index === 0} longest={longest} />
            <p className="text-muted-foreground font-mono text-xs">
              {hop.date
                ? `${day(hop.date.time)} ${clock(hop.date.time)} ${hop.date.assumedUtc ? "no zone given" : "UTC"}`
                : "no time recorded"}
            </p>
            <p className="text-muted-foreground text-xs">{security(hop)}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function Sender({ hop }: { hop: Hop }) {
  if (!hop.from) return <>Handled inside that server</>
  const { reverse, helo, ip, scope } = hop.from
  // without a reverse name, the only name is the one the machine claimed
  const name = reverse ?? (ip ? null : helo)
  return (
    <>
      from {name && <span className="text-foreground font-mono wrap-anywhere">{name}</span>}
      {ip && (
        <>
          {" "}
          {scope ? (
            <span className="font-mono">
              {ip} ({scope})
            </span>
          ) : (
            <Entity value={ip} />
          )}
        </>
      )}
      {!name && !ip && "a server that is not named"}
      {ip && helo && helo !== reverse && helo !== ip && (
        <>
          , which called itself <span className="font-mono wrap-anywhere">{helo}</span>
        </>
      )}
    </>
  )
}

function Delay({ hop, first, longest }: { hop: Hop; first: boolean; longest: number }) {
  if (hop.delay === null) {
    return <p className="text-sm">{first ? "Start" : "Delay unknown"}</p>
  }
  if (hop.delay < 0) {
    return <p className="text-warning text-sm">{formatDelay(-hop.delay)} early: clock skew</p>
  }
  return (
    <p className="flex items-center gap-2 text-sm">
      <span className="tabular w-28 shrink-0 font-mono whitespace-nowrap">
        +{formatDelay(hop.delay)}
      </span>
      <span className="bg-muted h-1.5 min-w-0 flex-1 rounded-r-[4px]" aria-hidden="true">
        <span
          className="bg-ramp-2 block h-full rounded-r-[4px]"
          style={{ width: `${Math.max(hop.delay > 0 ? 2 : 0, (hop.delay / longest) * 100)}%` }}
        />
      </span>
    </p>
  )
}

function security(hop: Hop): string {
  const how = hop.protocol ?? "Protocol not named"
  if (hop.tls) return `${how}, ${hop.tls.version ?? "TLS"}`
  if (!hop.from || hop.from.scope) return how
  return `${how}, no TLS recorded`
}
