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

// for the end of a sentence: canadian english writes "6:08 a.m.", and the full stop is already there
export const clockTime = (at: number | string, locale?: string): string =>
  new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }).replace(/\.$/, "")
