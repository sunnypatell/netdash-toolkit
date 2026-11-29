"use client"

import { useEffect, useState, type FormEvent } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { AlertTriangle, Loader2, Radio, ShieldAlert } from "lucide-react"
import { useAsyncAction } from "@/components/tools/shared/use-async-action"
import { fetchRelayHeaders, isProbeableUrl } from "@/lib/http-relay"
import { buildRedirectChain } from "@/lib/redirect-chain"
import { toast } from "sonner"
import type { TracedChain } from "./chain-view"

interface RelayPanelProps {
  target: string
  onTrace: (chain: TracedChain) => void
  onBusyChange?: (busy: boolean) => void
  // the id the shell's url field points its form attribute at
  formId?: string
}

export default function RelayPanel({ target, onTrace, onBusyChange, formId }: RelayPanelProps) {
  const [error, setError] = useState<string | null>(null)
  const [raw, setRaw] = useState("")

  const relay = useAsyncAction(
    async (signal, url: string) => ({ url, response: await fetchRelayHeaders(url, signal) }),
    {
      onSuccess: ({ url, response }) => {
        setRaw(response.raw)
        onTrace({ ...buildRedirectChain(response.blocks, url), source: "relay" })
        toast.success("Traced via relay - chain is labelled unverified")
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
    // the alert the input is described by carries the message; a toast said the same thing twice
    if (!target) {
      setError("Enter a URL first")
      return
    }
    if (!isProbeableUrl(target)) {
      setError("Only http:// and https:// URLs can be traced")
      return
    }
    setError(null)
    void relay.run(target)
  }

  return (
    <form id={formId} onSubmit={run} className="space-y-3">
      <Alert variant="destructive">
        <ShieldAlert className="h-4 w-4" />
        <AlertTitle>The chain comes from an unaffiliated third party</AlertTitle>
        {/* the relay is named once at the top of the page by the shared runtime
            disclosure; what only belongs here is what it can do to the answer */}
        <AlertDescription className="text-sm">
          The request goes through an unaffiliated third-party relay, which can invent, drop, or
          rewrite any hop. Treat the chain as indicative and confirm with curl before acting on it.
          It traces from its own network, so geography and user-agent based redirects may differ
          from what you would get.
        </AlertDescription>
      </Alert>
      <Button type="submit" disabled={relay.busy} variant="outline" className="w-full">
        {relay.busy ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Tracing via relay...
          </>
        ) : (
          <>
            <Radio className="mr-2 h-4 w-4" />
            Trace via relay
          </>
        )}
      </Button>
      <p className="text-muted-foreground text-xs">
        Rate limited to a small number of free lookups per day per IP. Unlike this page, the relay
        can start from an <span className="font-mono">http://</span> URL.
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription id="rc-url-error">{error}</AlertDescription>
        </Alert>
      )}
      {raw && (
        <div>
          <Label htmlFor="rc-relay-raw">Exactly what the relay returned</Label>
          <Textarea id="rc-relay-raw" readOnly value={raw} className="min-h-32 font-mono text-xs" />
        </div>
      )}
    </form>
  )
}
