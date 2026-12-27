import type { ReactNode } from "react"
import { Section } from "@/components/net/section"
import { Sentence, plain, type Piece } from "@/components/net/sentence"
import { CommandBlock } from "@/components/tools/shared/command-block"
import { Answer } from "@/components/ui/answer"
import { ResultCard } from "@/components/ui/result-card"
import { formatBits, formatSize, formatSpeed } from "@/lib/data-units"
import {
  compareMeasured,
  tolerableLoss,
  type Limit,
  type TcpLimits,
  type TcpPath,
} from "@/lib/network-math"
import { cn } from "@/lib/utils"

const MIB = 1024 ** 2
const windowText = (bytes: number) => formatSize(bytes, "binary")

export const msText = (ms: number): string =>
  `${ms.toLocaleString("en-US", { maximumSignificantDigits: 3 })} ms`

// fractions of a percent run out of digits long before loss stops mattering
function lossText(loss: number): string {
  if (loss >= 1e-5) return `${Number((loss * 100).toPrecision(2))}%`
  return `1 packet in ${Math.round(1 / loss).toLocaleString("en-US", { maximumSignificantDigits: 2 })}`
}

interface VerdictProps {
  path: TcpPath
  limits: TcpLimits
  km: number | null
  measured: number | null
}

export function verdictOf(path: TcpPath, limits: TcpLimits): Piece[] {
  const who = path.connections === 1 ? "One connection" : `${path.connections} connections`
  const why: Record<Limit, string> = {
    link: "The line itself is the limit.",
    window: `The ${windowText(path.windowBytes)} window is the limit: the sender runs out of data it may send and waits for replies.`,
    loss: `Packet loss of ${lossText(path.loss)} is the limit: every lost packet makes TCP slow down.`,
  }
  return [
    `${who} can move about `,
    { strong: formatSpeed(limits.bitsPerSecond) },
    ` over this ${formatSpeed(path.bitsPerSecond)} line. ${why[limits.limitedBy]}`,
  ]
}

export function Verdict({ path, limits, km, measured }: VerdictProps) {
  const pieces = verdictOf(path, limits)
  return (
    <>
      <div className="max-w-4xl space-y-2">
        <Answer spoken={plain(pieces)}>
          <Sentence pieces={pieces} />
        </Answer>
        {measured !== null && <MeasuredNote measured={measured} path={path} limits={limits} />}
      </div>

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        <Section
          title="Every limit"
          description="Each bar is the share of the line that limit would let through. The shortest one wins."
        >
          <LimitBars path={path} limits={limits} />
        </Section>
        <ResultCard
          title="In flight"
          data={[
            {
              label: "Round trip",
              value: msText(path.rttMs),
              ...(km !== null && {
                description: `The least that ${km.toLocaleString("en-US", { maximumFractionDigits: 1 })} km allows. Real routes usually take 1.5 to 2 times as long.`,
              }),
            },
            {
              label: "Bandwidth-delay product",
              value: windowText(limits.bdpBytes),
              description: `${Math.round(limits.bdpBytes).toLocaleString("en-US")} bytes: what the line holds, and the window that fills it`,
            },
            {
              label: "Window per connection",
              value: windowText(path.windowBytes),
              description: `${Math.round(path.windowBytes).toLocaleString("en-US")} bytes`,
            },
          ]}
        />
      </div>

      <Section title="What to do">
        <Advice path={path} limits={limits} />
      </Section>
    </>
  )
}

function LimitBars({ path, limits }: { path: TcpPath; limits: TcpLimits }) {
  const rows: { limit: Limit | null; name: string; detail: string; value: number }[] = [
    {
      limit: "link",
      name: "Line",
      detail: `${formatSpeed(path.bitsPerSecond)} after headers`,
      value: limits.link,
    },
    {
      limit: "window",
      name: "Window",
      detail: "Window divided by round trip",
      value: limits.window,
    },
  ]
  if (limits.mathis !== null && limits.cubic !== null && limits.loss !== null) {
    rows.push(
      {
        limit: "loss",
        name: "Loss, CUBIC",
        detail: "What Linux, Windows and macOS run",
        value: limits.loss,
      },
      {
        limit: null,
        name: "Loss, Reno",
        detail: "The Mathis formula, for older stacks",
        value: limits.mathis,
      }
    )
  }

  return (
    <ul className="space-y-4">
      {rows.map(({ limit, name, detail, value }) => {
        const wins = limit === limits.limitedBy
        return (
          <li key={name} className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
              <span>
                <span className="font-medium">{name}</span>{" "}
                <span className="text-muted-foreground">{detail}</span>
              </span>
              <span className={cn("tabular font-mono", wins && "font-semibold")}>
                {formatSpeed(value)}
                {wins && <span className="font-sans"> (the limit)</span>}
              </span>
            </div>
            <div aria-hidden="true" className="bg-muted h-2 overflow-hidden rounded-full">
              <div
                className={cn(
                  "h-full min-w-1 rounded-full",
                  wins ? "bg-foreground" : "bg-muted-foreground/60"
                )}
                style={{ width: `${Math.min(100, (value / path.bitsPerSecond) * 100)}%` }}
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function MeasuredNote({
  measured,
  path,
  limits,
}: {
  measured: number
  path: TcpPath
  limits: TcpLimits
}) {
  const { inFlightBytes, fit } = compareMeasured(measured, limits, path)
  const inFlight = windowText(inFlightBytes)
  const text = {
    matches: `Your ${formatSpeed(measured)} fits that, so this is the likely cause.`,
    slower: `Your ${formatSpeed(measured)} is well under it, so something else is in the way. It means about ${inFlight} in flight per connection: check whether the real window is that size, then loss, disks, CPU and any traffic shaping.`,
    faster: `Your ${formatSpeed(measured)} is above it, so ${limits.limitedBy === "loss" ? "there is less loss than that, or the sender runs BBR" : "one of these numbers is off"}. It takes ${inFlight} in flight per connection.`,
  }[fit]
  return <p className="text-pretty">{text}</p>
}

function Advice({ path, limits }: { path: TcpPath; limits: TcpLimits }) {
  const each = limits.bitsPerSecond / path.connections
  const enough = Math.ceil(limits.link / each)
  const parallel: ReactNode = enough <= 200 && (
    <> Or run about {enough} connections at once, which share the line between them.</>
  )

  if (limits.limitedBy === "link") {
    return (
      <p className="max-w-3xl text-sm text-pretty">
        Nothing in the path holds TCP back. If you still measure less, look at the two ends: a slow
        disk, one busy CPU core, Wi-Fi, or a provider that shapes each connection. A test between
        memory on both sides, such as <code className="font-mono">iperf3</code>, rules out disks.
      </p>
    )
  }

  if (limits.limitedBy === "loss") {
    return (
      <div className="max-w-3xl space-y-3 text-sm">
        <p className="text-pretty">
          Find where packets go missing first: errors on an interface, a duplex mismatch, a dirty
          fibre, a shaper or a full queue. To fill this line, loss has to stay below{" "}
          {lossText(tolerableLoss(path, limits.link))}.{parallel}
        </p>
        <p className="text-pretty">
          On Linux, BBR ignores occasional loss and often recovers most of the speed:
        </p>
        <CommandBlock
          label="BBR command for Linux"
          text={
            "sudo sysctl -w net.core.default_qdisc=fq\nsudo sysctl -w net.ipv4.tcp_congestion_control=bbr"
          }
        />
      </div>
    )
  }

  const needed = limits.bdpBytes / path.connections
  // half of a socket buffer goes to bookkeeping, so it has to be twice the window
  const buffer = Math.min(2 ** 31 - 1, Math.ceil((2 * needed) / MIB) * MIB)
  // the defaults on linux, which a command must not lower (docs.kernel.org, ip-sysctl)
  const send = Math.max(4 * MIB, buffer)
  const receive = Math.max(32 * MIB, buffer)
  return (
    <div className="max-w-3xl space-y-3 text-sm">
      <p className="text-pretty">
        Filling this line takes a window of {windowText(needed)}
        {path.connections > 1 && " on every connection"}. Allow it on both ends, as the smaller side
        decides.{parallel}
      </p>
      <h3 className="font-medium">Linux</h3>
      {buffer <= 4 * MIB ? (
        <p className="text-pretty">
          Linux already allows a window this large by itself, so there is no limit to raise. If
          yours stays smaller, the program sets its own buffer size, or a device on the path removes
          the window scaling option.
        </p>
      ) : (
        <CommandBlock
          label="buffer sizes for Linux"
          text={[
            `sudo sysctl -w net.core.rmem_max=${send} net.core.wmem_max=${send}`,
            `sudo sysctl -w net.ipv4.tcp_rmem="4096 131072 ${receive}"`,
            `sudo sysctl -w net.ipv4.tcp_wmem="4096 16384 ${send}"`,
          ].join("\n")}
        />
      )}
      <h3 className="font-medium">Windows, as administrator</h3>
      <CommandBlock
        label="window tuning for Windows"
        text={`netsh interface tcp set global autotuninglevel=${needed > 16 * MIB ? "experimental" : "normal"}`}
      />
      <h3 className="font-medium">Then measure</h3>
      <CommandBlock
        label="iperf3 test"
        text={`iperf3 -c server.example.com -t 30 -P ${path.connections}`}
      />
      {needed > 16 * MIB && (
        <p className="text-muted-foreground text-pretty">
          Windows stops at 16 MiB on its normal setting, which is{" "}
          {formatBits((16 * MIB * 8 * 1000) / path.rttMs, { kind: "bit", rate: true })} at this
          distance.
        </p>
      )}
    </div>
  )
}
