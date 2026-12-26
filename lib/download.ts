// one blob path for every export; the 23 hand-rolled copies missed revokes and mime types

export type DownloadMime =
  "text/plain" | "text/csv" | "text/calendar" | "application/json" | "image/png"

export function downloadTextFile(
  content: string,
  filename: string,
  mime: DownloadMime = "text/plain"
): void {
  downloadBlob(new Blob([content], { type: `${mime};charset=utf-8` }), filename)
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

// YYYY-MM-DD, for datestamped export filenames
export function dateStamp(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10)
}
