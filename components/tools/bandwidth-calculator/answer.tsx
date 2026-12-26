import { Answer } from "@/components/ui/answer"
import { formatTransferDuration, type Transfer } from "@/lib/bandwidth"
import { formatSize, formatSpeed } from "@/lib/data-units"

// "8h" rather than "8h 0m 0s", and nothing finer than three units
export const span = (seconds: number): string =>
  formatTransferDuration(seconds)
    .split(" ")
    .slice(0, seconds < 1 ? 2 : 3)
    .join(" ")
    .replace(/(?: 0[hms])+$/, "")

function sentence(transfer: Transfer): [string, string, string] {
  const { solved, bytes, bitsPerSecond, seconds, allowedSeconds, neededBitsPerSecond } = transfer
  const size = formatSize(bytes)
  const speed = formatSpeed(bitsPerSecond)
  if (solved === "size") return [`${speed} for ${span(seconds)} moves `, size, "."]
  if (solved === "speed") return [`Moving ${size} in ${span(seconds)} needs a line of `, speed, "."]
  const time: [string, string, string] = [`${size} over ${speed} takes `, span(seconds), "."]
  if (solved === "time" || allowedSeconds === null) return time
  return seconds <= allowedSeconds
    ? [time[0], time[1], `, so it fits in ${span(allowedSeconds)}.`]
    : [
        time[0],
        time[1],
        `, too long for ${span(allowedSeconds)}. That needs ${formatSpeed(neededBitsPerSecond!)}.`,
      ]
}

export const answerText = (transfer: Transfer): string => sentence(transfer).join("")

export function TransferAnswer({ transfer }: { transfer: Transfer }) {
  const [before, value, after] = sentence(transfer)
  return (
    <Answer spoken={answerText(transfer)}>
      {before}
      <strong className="tabular">{value}</strong>
      {after}
    </Answer>
  )
}
