import { cn } from "@/lib/utils"

// the 32-bit row an rfc header diagram draws, split where the prefix ends: it shows what a mask does
export function BitRuler({ address, prefix }: { address: string; prefix: number }) {
  const octets = address.split(".").map(Number)
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return null
  }
  const bits = octets.flatMap((o) => o.toString(2).padStart(8, "0").split(""))
  const hostBits = 32 - prefix
  const summary =
    prefix === 0
      ? `${address}/0: every bit is host, there is no network part`
      : prefix === 32
        ? `${address}/32: every bit is network, a single address`
        : `${address}/${prefix}: the first ${prefix} bits are the network, the last ${hostBits} the host`

  return (
    <figure className="space-y-2">
      <div
        role="img"
        aria-label={summary}
        className="flex flex-wrap gap-x-3 gap-y-2 font-mono text-[0.8125rem]"
      >
        {[0, 1, 2, 3].map((o) => (
          <div key={o} className="flex" aria-hidden="true">
            {bits.slice(o * 8, o * 8 + 8).map((bit, i) => {
              const n = o * 8 + i
              const network = n < prefix
              return (
                <span
                  key={i}
                  className={cn(
                    "flex h-6 w-4 items-center justify-center tabular-nums sm:w-5",
                    network ? "bg-primary/15 text-foreground" : "bg-muted text-muted-foreground",
                    i === 0 && "rounded-l-sm",
                    i === 7 && "rounded-r-sm",
                    // the boundary itself, drawn as a rule rather than a gap so the octet stays whole
                    n === prefix - 1 && prefix < 32 && "border-primary border-r-2"
                  )}
                >
                  {bit}
                </span>
              )
            })}
          </div>
        ))}
      </div>
      <figcaption className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="bg-primary/15 size-2.5 rounded-sm" aria-hidden="true" />
          Network, {prefix} {prefix === 1 ? "bit" : "bits"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="bg-muted border-border size-2.5 rounded-sm border" aria-hidden="true" />
          Host, {hostBits} {hostBits === 1 ? "bit" : "bits"}
        </span>
      </figcaption>
    </figure>
  )
}
