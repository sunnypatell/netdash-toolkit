"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { AlertTriangle, Loader2, Radio, ShieldAlert } from "lucide-react"
import { useAsyncAction } from "@/components/tools/shared/use-async-action"
import { fetchRelayHeaders, isProbeableUrl } from "@/lib/http-relay"
import { toast } from "sonner"
import type { GradeInput } from "./grade-report"

interface RelayPanelProps {
  target: string
  hostLabel: string
  onGrade: (input: GradeInput) => void
  onBusyChange?: (busy: boolean) => void
  // the id the shell's url field points its form attribute at
  formId?: string
}

export default function RelayPanel({
  target,
  hostLabel,
  onGrade,
  onBusyChange,
  formId,
}: RelayPanelProps) {
  const [error, setError] = useState<string | null>(null)
  const [raw, setRaw] = useState("")

  const relay = useAsyncAction(
    async (signal, url: string, label: string) => ({
      url,
      label,
      response: await fetchRelayHeaders(url, signal),
    }),
    {
      onSuccess: ({ url, label, response }) => {
        setRaw(response.raw)
        onGrade({ label, source: "relay", url, blocks: response.blocks })
        toast.success("Fetched via relay - result is labelled unverified")
      },
      onError: (err) => {
        const message = err.message || "Relay request failed"
        setError(message)
        toast.error(message)
      },
    }
  )

  // cleared on unmount too, so leaving the tab mid-request cannot strand the shell's aria-busy
  useEffect(() => {
    if (!relay.busy) return
    onBusyChange?.(true)
    return () => onBusyChange?.(false)
  }, [relay.busy, onBusyChange])

  const run = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (relay.busy) return
    if (!target) {
      setError("Enter a URL first")
      return
    }
    if (!isProbeableUrl(target)) {
      setError("Only http:// and https:// URLs can be fetched")
      return
    }
    setError(null)
    void relay.run(target, hostLabel)
  }

  return (
    <form id={formId} onSubmit={run} className="space-y-3">
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>This route is not trustworthy for a security verdict</AlertTitle>
        {/* the relay is named once at the top of the page by the shared runtime
            disclosure; what only belongs here is what it can do to the answer */}
        <AlertDescription className="text-sm">
          The request goes through an unaffiliated third-party relay, which can add, drop, or
          rewrite any header before you see it - so a security grade computed from its output proves
          nothing about the real server. Use it to get a quick look, then confirm with the curl
          paste before you act on it.
        </AlertDescription>
      </Alert>
      <Button type="submit" disabled={relay.busy} variant="outline" className="w-full">
        {relay.busy ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Fetching via relay...
          </>
        ) : (
          <>
            <Radio className="mr-2 h-4 w-4" />
            Fetch headers via relay
          </>
        )}
      </Button>
      <p className="text-muted-foreground text-xs">
        The relay is rate limited to a small number of free lookups per day per IP.
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription id="sh-url-error">{error}</AlertDescription>
        </Alert>
      )}
      {raw && (
        <div>
          <Label htmlFor="sh-relay-raw">Exactly what the relay returned</Label>
          <Textarea id="sh-relay-raw" readOnly value={raw} className="min-h-32 font-mono text-xs" />
        </div>
      )}
    </form>
  )
}
