"use client"

import { useId, useRef, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Examples } from "@/components/ui/examples"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { RunError } from "@/components/net/run-status"
import { curlCommand } from "@/lib/http-input"
import { looksLikeHeaders } from "@/lib/http-header-parse"
import { PLACES } from "@/lib/net/globalping/locations"
import type { HttpTool } from "./use-http-tool"

interface HttpFormProps {
  tool: HttpTool<unknown>
  label: string
  runLabel: string
  examples: readonly string[]
}

export function HttpForm({ tool, label, runLabel, examples }: HttpFormProps) {
  const fieldId = useId()
  const form = useRef<HTMLFormElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const { text, error, isPaste, busy } = tool
  const describedBy = error ? `${fieldId}-error ${fieldId}-hint` : `${fieldId}-hint`

  return (
    <form
      ref={form}
      data-not-in-link={tool.unlinked || undefined}
      className="space-y-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !isPaste) tool.run()
      }}
    >
      <label htmlFor={fieldId} className="block text-sm font-medium">
        {label}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <Textarea
          ref={field}
          id={fieldId}
          rows={isPaste ? 8 : 1}
          value={text}
          onChange={(event) => tool.change(event.target.value)}
          onPaste={(event) => {
            const clip = event.clipboardData.getData("text")
            // headers take the whole field, wherever the cursor was
            if (!looksLikeHeaders(clip) || isPaste) return
            event.preventDefault()
            const { selectionStart, selectionEnd, value } = event.currentTarget
            tool.change(clip, selectionEnd - selectionStart < value.length)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
            if (isPaste) return
            event.preventDefault()
            form.current?.requestSubmit()
          }}
          placeholder="https://example.com/page"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          className="scrollbar-slim max-h-72 min-h-10 min-w-0 flex-1 resize-none font-mono break-all md:text-sm"
        />
        <div className="flex gap-2">
          {isPaste ? (
            <Button
              type="button"
              variant="outline"
              className="h-10 min-w-20 flex-1"
              onClick={() => {
                tool.change("")
                field.current?.focus()
              }}
            >
              Clear
            </Button>
          ) : (
            <>
              <VantageSelect tool={tool} />
              {busy ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 min-w-20"
                  onClick={(event) => {
                    // react turns this node into the submit button mid-click, which would ask again
                    event.preventDefault()
                    tool.stop()
                  }}
                >
                  Stop
                </Button>
              ) : (
                <Button type="submit" className="h-10 min-w-20">
                  {runLabel}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {error && (
        <p id={`${fieldId}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <p id={`${fieldId}-hint`} role="status" className="text-muted-foreground text-sm">
        {hintFor(tool)}
      </p>
      {!text && (
        <Examples
          values={examples}
          onPick={(example) => {
            tool.change(example)
            tool.run(example)
          }}
        />
      )}
    </form>
  )
}

function hintFor({ isPaste, user, isPrivate, from }: HttpTool<unknown>): string {
  if (isPaste) return "Read on this device. Nothing was sent."
  if (user) {
    return `Left out ${user.name}, the sign-in name before the @. The address itself belongs to ${new URL(user.url).host}.`
  }
  if (isPrivate && from !== "device") {
    return "This address seems to hold a password or token. It would go to an outside service whose results are public, so take it out unless it has expired."
  }
  return "Raw headers work too: paste them here and they never leave this device."
}

// where the request starts from, since a site can answer each country differently
function VantageSelect({ tool }: { tool: HttpTool<unknown> }) {
  return (
    <Select value={tool.from} onValueChange={tool.setFrom}>
      <SelectTrigger
        aria-label="Ask from"
        className="min-w-0 flex-1 data-[size=default]:h-10 sm:w-44"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {tool.desktop && <SelectItem value="device">This device</SelectItem>}
        {PLACES.map((place) => (
          <SelectItem key={place.code} value={place.code}>
            {place.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const never = () => () => {}
const onWindows = () => /windows/i.test(navigator.userAgent)

// the way out when no probe can reach the address: run it there, paste it here
function CurlFallback({ url, lead }: { url: string; lead: string }) {
  const windows = useSyncExternalStore(never, onWindows, () => false)
  const command = curlCommand(url, windows)
  return (
    <div className="space-y-2 text-sm">
      <p className="text-pretty">{lead}</p>
      <div className="bg-muted flex items-center gap-2 rounded-md pl-3">
        <code
          tabIndex={0}
          aria-label="curl command"
          className="scrollbar-slim focus-visible:ring-ring min-w-0 flex-1 overflow-x-auto rounded-sm py-2.5 font-mono text-xs whitespace-pre outline-none focus-visible:ring-2"
        >
          {command}
        </code>
        <CopyButton value={command} label="curl command" />
      </div>
    </div>
  )
}

// everything that can go wrong between the field and an answer
export function HttpTrouble({ tool }: { tool: HttpTool<unknown> }) {
  if (tool.isPaste) return null
  if (tool.hidden) {
    const { url, reason } = tool.hidden
    return (
      <CurlFallback
        url={url}
        lead={`${reason}, so nothing on the internet can reach it. Run this on a machine that can, then paste what it prints into the field above.`}
      />
    )
  }
  if (!tool.failure) return null
  return (
    <div className="space-y-4">
      <RunError error={tool.failure} onRetry={() => tool.run()} />
      {tool.asked && (
        <CurlFallback
          url={tool.asked}
          lead="Or ask it yourself, then paste what it prints into the field above."
        />
      )}
    </div>
  )
}
