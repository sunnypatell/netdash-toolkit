"use client"

import { useEffect, useState } from "react"
import { BusyButton } from "@/components/ui/busy-button"
import { useAuth } from "@/contexts/auth-context"

// asks for the one thing sharing needs, without sounding like something went wrong
export function VerifyEmail({ email, reason }: { email: string; reason: string }) {
  const { account, refreshUser } = useAuth()
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // the link opens in another tab or on a phone, so coming back here is the moment to look
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUser()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [refreshUser])

  const run = async (work: () => Promise<string | null>, done: string) => {
    setBusy(true)
    setMessage((await work()) ?? done)
    setBusy(false)
  }

  return (
    <div className="space-y-3">
      <p className="text-sm">
        {reason} We email a link to <strong className="break-all">{email}</strong>. Open it, then
        come back here.
      </p>
      <div className="flex flex-wrap gap-2">
        <BusyButton
          type="button"
          size="sm"
          busy={busy}
          onClick={() =>
            void run(
              () => account((api, { auth }) => api.sendVerification(auth)),
              "The link is on its way. Check the spam folder if it does not arrive."
            )
          }
        >
          Send the link
        </BusyButton>
        <BusyButton
          type="button"
          size="sm"
          variant="outline"
          busy={busy}
          onClick={() => void run(refreshUser, "That address is not verified yet.")}
        >
          I opened the link
        </BusyButton>
      </div>
      <p role="status" className="text-muted-foreground text-sm empty:hidden">
        {message}
      </p>
    </div>
  )
}
