"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { AlertTriangle, ExternalLink, Info, Loader2 } from "lucide-react"
import { useAsyncAction } from "@/components/tools/shared/use-async-action"
import { gradeColor } from "./grade-report"

// mozilla runs the scan themselves and sends access-control-allow-origin: *, so nothing is relayed
const OBSERVATORY_ENDPOINT = "https://observatory-api.mdn.mozilla.net/api/v2/scan"
export const OBSERVATORY_HOST = "observatory-api.mdn.mozilla.net"

interface ObservatoryResult {
  grade: string
  score: number
  testsPassed: number
  testsFailed: number
  testsQuantity: number
  scannedAt: string
  detailsUrl: string
  host: string
}

interface ObservatoryPanelProps {
  host: string
  onBusyChange?: (busy: boolean) => void
  // the id the shell's url field points its form attribute at
  formId?: string
}

async function scanHost(host: string, signal: AbortSignal): Promise<ObservatoryResult> {
  const res = await fetch(`${OBSERVATORY_ENDPOINT}?host=${encodeURIComponent(host)}`, {
    method: "POST",
    signal,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(data?.message ? String(data.message) : `Observatory returned ${res.status}`)
  }
  if (data?.error) throw new Error(String(data.error))
  return {
    grade: String(data?.grade ?? "?"),
    score: Number(data?.score ?? 0),
    testsPassed: Number(data?.tests_passed ?? 0),
    testsFailed: Number(data?.tests_failed ?? 0),
    testsQuantity: Number(data?.tests_quantity ?? 0),
    scannedAt: String(data?.scanned_at ?? ""),
    detailsUrl: String(
      data?.details_url ?? `https://developer.mozilla.org/en-US/observatory/analyze?host=${host}`
    ),
    host,
  }
}

export default function ObservatoryPanel({ host, onBusyChange, formId }: ObservatoryPanelProps) {
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ObservatoryResult | null>(null)

  const scan = useAsyncAction((signal, target: string) => scanHost(target, signal), {
    onSuccess: setResult,
    onError: (err) => setError(err.message || "Observatory scan failed"),
  })

  // cleared on unmount too, so leaving the tab mid-scan cannot strand the shell's aria-busy
  useEffect(() => {
    if (!scan.busy) return
    onBusyChange?.(true)
    return () => onBusyChange?.(false)
  }, [scan.busy, onBusyChange])

  const run = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (scan.busy) return
    if (!host) {
      setError("Enter a hostname first")
      return
    }
    setError(null)
    setResult(null)
    void scan.run(host)
  }

  return (
    <form id={formId} onSubmit={run} className="space-y-3">
      <Alert>
        <Info className="h-4 w-4" />
        <AlertDescription className="text-sm">
          Mozilla scans the host from their own servers, so the grade is theirs and not relayed. The
          request goes to <span className="font-mono">{OBSERVATORY_HOST}</span> and carries the
          hostname. Two things to know: the scan is <strong>publicly recorded</strong> on MDN&apos;s
          Observatory site, and its methodology covers more than headers (redirects, cookies,
          subresource integrity, CORS policy), so its grade will not match the header checklist.
        </AlertDescription>
      </Alert>
      <Button type="submit" disabled={scan.busy || !host} className="w-full">
        {scan.busy ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Scanning {host}...
          </>
        ) : (
          `Scan ${host || "host"} with Observatory`
        )}
      </Button>
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription id="sh-observatory-error">{error}</AlertDescription>
        </Alert>
      )}
      <div aria-live="polite" aria-busy={scan.busy}>
        {result && (
          <div className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div
                className={`inline-flex h-14 w-14 items-center justify-center rounded-full text-xl font-semibold ${gradeColor(result.grade)}`}
              >
                {result.grade}
              </div>
              <div>
                <p className="font-medium">
                  {result.host} - score {result.score}
                </p>
                <p className="text-muted-foreground text-sm">
                  {result.testsPassed} of {result.testsQuantity} tests passed, {result.testsFailed}{" "}
                  failed
                </p>
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              Scanned by Mozilla at {result.scannedAt || "unknown time"}.{" "}
              <a
                href={result.detailsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                Full per-test breakdown on MDN <ExternalLink className="inline h-3 w-3" />
              </a>
            </p>
          </div>
        )}
      </div>
    </form>
  )
}
