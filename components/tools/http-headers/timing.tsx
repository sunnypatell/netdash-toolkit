import { formatMs } from "@/lib/net/globalping/results"
import type { HttpTimings } from "@/lib/redirect-chain"

const PHASES: [key: keyof HttpTimings, label: string, meaning: string][] = [
  ["dns", "Name lookup", "finding the address"],
  ["tcp", "Connection", "opening the connection"],
  ["tls", "Encryption", "agreeing on encryption"],
  ["firstByte", "Waiting", "waiting for the server to begin"],
  ["download", "Download", "receiving the answer"],
]

export const hasTimings = (timings: HttpTimings | undefined): timings is HttpTimings =>
  PHASES.some(([key]) => typeof timings?.[key] === "number")

// each bar starts where the one before it ended
export function Timing({ timings }: { timings: HttpTimings }) {
  const phases = PHASES.flatMap(([key, label, meaning]) => {
    const ms = timings[key]
    return typeof ms === "number" ? [{ label, meaning, ms }] : []
  })
  const sum = phases.reduce((total, { ms }) => total + ms, 0)
  const total = Math.max(timings.total ?? 0, sum, 1)
  const longest = phases.reduce((most, phase) => (phase.ms > most.ms ? phase : most))
  const starts = phases.map((_, index) =>
    phases.slice(0, index).reduce((before, { ms }) => before + ms, 0)
  )
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {formatMs(total)} in all, most of it {longest.meaning}.
      </p>
      <dl className="space-y-1.5">
        {phases.map(({ label, ms }, index) => (
          <div
            key={label}
            className="grid grid-cols-[6.5rem_1fr_4.5rem] items-center gap-3 text-sm sm:grid-cols-[8rem_1fr_5rem]"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="contents">
              <span aria-hidden="true" className="bg-muted relative h-2.5 rounded-sm">
                <span
                  className="bg-ramp-2 absolute inset-y-0 min-w-0.5 rounded-sm"
                  style={{
                    left: `${(starts[index] / total) * 100}%`,
                    width: `${(ms / total) * 100}%`,
                  }}
                />
              </span>
              <span className="tabular text-right font-mono">{formatMs(ms)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
