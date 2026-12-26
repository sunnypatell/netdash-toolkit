"use client"

import { useId, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Examples } from "@/components/ui/examples"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

interface TargetFormProps {
  label: string
  value: string
  onChange: (value: string) => void
  onRun: (value: string) => void
  onStop?: () => void
  busy?: boolean
  runLabel?: string
  placeholder?: string
  // why the current value cannot run; shown under the field and announced
  error?: string | null
  hint?: ReactNode
  examples?: readonly string[]
  // selects and switches that belong to this run, between the target and the button
  children?: ReactNode
  className?: string
}

export function TargetForm({
  label,
  value,
  onChange,
  onRun,
  onStop,
  busy = false,
  runLabel = "Run",
  placeholder,
  error,
  hint,
  examples,
  children,
  className,
}: TargetFormProps) {
  const id = useId()
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ")

  return (
    <form
      className={cn("space-y-2", className)}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) onRun(value)
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="flex flex-wrap items-end gap-2 lg:flex-nowrap">
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          enterKeyHint="go"
          className={cn(
            "h-10 flex-1 font-mono md:text-sm",
            children && "basis-full lg:min-w-56 lg:basis-0"
          )}
        />
        {children && (
          <div className="flex min-h-10 min-w-0 grow basis-56 flex-wrap items-center gap-2 lg:grow-0 lg:basis-auto">
            {children}
          </div>
        )}
        {busy && onStop ? (
          <Button
            type="button"
            variant="outline"
            className="h-10 min-w-20"
            onClick={(event) => {
              // react reuses this node as the submit button mid-click, which would run it again
              event.preventDefault()
              onStop()
            }}
          >
            Stop
          </Button>
        ) : (
          <Button type="submit" className="h-10 min-w-20" disabled={busy}>
            {busy ? "Running" : runLabel}
          </Button>
        )}
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
      {examples && examples.length > 0 && !value && (
        <Examples
          values={examples}
          onPick={(example) => {
            onChange(example)
            onRun(example)
          }}
        />
      )}
    </form>
  )
}
