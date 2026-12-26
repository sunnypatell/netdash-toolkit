"use client"

import { useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  forgetToken,
  getQuota,
  getToken,
  measurementUrl,
  saveToken,
  subscribeQuota,
} from "@/lib/net/globalping/client"
import { describeNetError, NetError } from "@/lib/net/request"

const TIME = { hour: "numeric", minute: "2-digit" } as const

function whyNotSaved(error: unknown): string {
  if (error instanceof NetError && error.status === 401)
    return "Globalping did not accept this token. Copy it again from your dashboard."
  const { title, detail } = describeNetError(error)
  return `The token could not be checked, so it was not saved. ${title}. ${detail}`
}

const linkClass =
  "text-link focus-visible:ring-ring rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2"

// credit, the public-results notice globalping's terms call for, and what is left of the free hour
export function ProbeNote({ measurementId }: { measurementId?: string }) {
  const quota = useSyncExternalStore(subscribeQuota, getQuota, () => null)
  return (
    <div className="text-muted-foreground max-w-3xl text-xs text-pretty">
      <p>
        Measured by{" "}
        <a
          href={measurementId ? measurementUrl(measurementId) : "https://globalping.io"}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          Globalping
          <span className="sr-only"> (opens in a new tab)</span>
        </a>{" "}
        volunteer probes. Results are public, and Globalping may publish them.
        {quota && quota.remaining < quota.limit && (
          <span className="tabular">
            {" "}
            {quota.remaining} of {quota.limit} free tests left, refilled at{" "}
            {new Date(quota.resetsAt).toLocaleTimeString([], TIME)}.
          </span>
        )}
      </p>
      <OwnToken />
    </div>
  )
}

function OwnToken() {
  const saved = useSyncExternalStore(subscribeQuota, getToken, () => null) !== null
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  // saving and removing both take away the button that had focus
  const heading = useRef<HTMLElement>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    const token = text.trim()
    if (!token) return setError("Paste the token first. It is on your Globalping dashboard.")
    setBusy(true)
    setError(null)
    try {
      if (await saveToken(token)) {
        setText("")
        heading.current?.focus()
      } else setError("This browser blocks storage for this site, so the token cannot be kept.")
    } catch (failure) {
      setError(whyNotSaved(failure))
    } finally {
      setBusy(false)
    }
  }

  const remove = () => {
    forgetToken()
    heading.current?.focus()
  }

  return (
    <details>
      <summary
        ref={heading}
        className="focus-visible:ring-ring hover:text-foreground w-fit cursor-pointer rounded-sm py-1 outline-none focus-visible:ring-2"
      >
        {saved ? "Using your own Globalping token" : "Use your own free Globalping token"}
      </summary>
      <div className="space-y-2 py-1 pl-4">
        {saved ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p>Saved on this device and sent only to Globalping.</p>
            <Button type="button" variant="outline" size="sm" onClick={remove}>
              Remove token
            </Button>
          </div>
        ) : (
          <>
            <p>
              A free account gives you 500 tests an hour instead of 250. From 22 February 2027 it is
              also needed to test any page below a site&apos;s front page.{" "}
              <a
                href="https://dash.globalping.io/tokens"
                target="_blank"
                rel="noopener noreferrer"
                className={linkClass}
              >
                Get a token
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </p>
            <form onSubmit={(event) => void save(event)} noValidate className="space-y-1">
              <label htmlFor={id} className="text-foreground block font-medium">
                Globalping token
              </label>
              <div className="flex max-w-md gap-2">
                <Input
                  id={id}
                  type="password"
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value)
                    setError(null)
                  }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={`${id}-${error ? "error" : "hint"}`}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                />
                <Button type="submit" variant="outline" disabled={busy}>
                  {busy ? "Checking" : "Save"}
                </Button>
              </div>
              {error ? (
                <p id={`${id}-error`} role="alert" className="text-destructive">
                  {error}
                </p>
              ) : (
                <p id={`${id}-hint`}>It stays on this device and is sent only to Globalping.</p>
              )}
            </form>
          </>
        )}
      </div>
    </details>
  )
}
