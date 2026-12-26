"use client"

import { useState } from "react"
import { Eye, EyeOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

const MIN_LENGTH = 8

interface PasswordFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  // tells a password manager whether to fill or to offer a new one
  autoComplete: "current-password" | "new-password"
  error?: string | null
}

// seeing what was typed replaces typing it twice
export function PasswordField({ label, value, onChange, autoComplete, error }: PasswordFieldProps) {
  const [shown, setShown] = useState(false)
  const Icon = shown ? EyeOff : Eye
  const hint = autoComplete === "new-password" ? `At least ${MIN_LENGTH} characters` : undefined
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <div className="flex gap-2">
          <Input
            {...control}
            type={shown ? "text" : "password"}
            autoComplete={autoComplete}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-pressed={shown}
            aria-label={`Show ${label.toLowerCase()}`}
            onClick={() => setShown((v) => !v)}
          >
            <Icon aria-hidden="true" />
          </Button>
        </div>
      )}
    </Field>
  )
}

// for a new password only: an account made earlier may have a shorter one
export function passwordProblem(password: string): string | null {
  if (!password) return "Enter a password."
  return password.length < MIN_LENGTH ? `Use at least ${MIN_LENGTH} characters.` : null
}

export function emailProblem(email: string): string | null {
  if (!email.trim()) return "Enter your email address."
  return /^[^\s@]+@[^\s@]+$/.test(email.trim())
    ? null
    : "That is not an email address. Try one like you@example.com."
}
