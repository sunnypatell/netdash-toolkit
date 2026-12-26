export function formatDate(timestamp: number): string {
  if (!timestamp) return "an unknown date"
  return new Date(timestamp).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}

// a reader elsewhere needs the time zone, the person looking at their own screen does not
export function formatDateTime(timestamp: number, withZone = false): string {
  if (!timestamp) return "an unknown date"
  return new Date(timestamp).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(withZone && { timeZoneName: "short" }),
  })
}

export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`
}
