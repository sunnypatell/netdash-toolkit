// single source for both unit ladders; the inline copies disagreed on KB vs KiB

// decimal (SI): 1 kB = 1000 B. binary (IEC): 1 KiB = 1024 B.
export const SI_BYTE_UNITS = ["B", "kB", "MB", "GB", "TB", "PB"] as const
export const IEC_BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const

export function formatBytes(
  bytes: number,
  opts: { binary?: boolean; decimals?: number } = {}
): string {
  const { binary = true, decimals = 1 } = opts
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  const base = binary ? 1024 : 1000
  const units = binary ? IEC_BYTE_UNITS : SI_BYTE_UNITS
  if (bytes < base) return `${bytes} B`
  let exp = Math.min(Math.floor(Math.log(bytes) / Math.log(base)), units.length - 1)
  // 1023.96 KiB rounds to "1024.0 KiB", which is 1.0 MiB
  if (exp < units.length - 1 && Number((bytes / base ** exp).toFixed(decimals)) >= base) exp++
  return `${(bytes / base ** exp).toFixed(decimals)} ${units[exp]}`
}

// 1234567 -> "1.2M"; used for host counts and reference tables
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0"
  if (Math.abs(value) >= 1e9) return `${(value / 1e9).toFixed(1)}B`
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(1)}M`
  if (Math.abs(value) >= 1e3) return `${(value / 1e3).toFixed(1)}K`
  return value.toString()
}

// milliseconds -> "1.2s" / "340ms" / "2m 05s"; shared by dns + network tester
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0ms"
  // each band is chosen on the rounded value, so 999.6ms and 59.96s carry upward
  if (Math.round(ms) < 1000) return `${Math.round(ms)}ms`
  const tenths = Math.round(ms / 100)
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}s`
  const total = Math.round(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`
}
