// whole units, two at most: received lines carry seconds, so nothing finer exists
export function formatDelay(ms: number): string {
  const total = Math.round(ms / 1000)
  if (total < 60) return `${total} s`
  const units: Array<[number, string]> = [
    [86_400, "d"],
    [3600, "h"],
    [60, "min"],
    [1, "s"],
  ]
  const at = units.findIndex(([size]) => total >= size)
  const [size, name] = units[at]
  const rest = Math.floor((total % size) / units[at + 1][0])
  return `${Math.floor(total / size)} ${name}${rest ? ` ${rest} ${units[at + 1][1]}` : ""}`
}
