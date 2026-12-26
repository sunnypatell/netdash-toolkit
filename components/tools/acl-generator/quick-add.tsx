"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { parseAcl, type ParsedAcl } from "@/lib/acl/parse"

interface QuickAddProps {
  onAdd: (parsed: ParsedAcl) => void
}

// one box for both habits: type a rule and press enter, or paste a whole list
export function QuickAdd({ onAdd }: QuickAddProps) {
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)

  const submit = (value: string): boolean => {
    if (!value.trim()) return false
    const parsed = parseAcl(value)
    if (parsed.rules.length === 0) {
      const [first] = parsed.unread
      setText(value)
      setError(
        first
          ? `${first.reason} Try allow tcp 10.0.0.0/8 any 443.`
          : "No rule was found in that text. Try allow tcp 10.0.0.0/8 any 443."
      )
      return false
    }
    onAdd(parsed)
    setText("")
    setError(null)
    return true
  }

  return (
    <Field
      label="Add rules"
      hint="Type one and press Enter, or paste a Cisco ACL to import it."
      error={error}
      className="max-w-3xl"
    >
      {(control) => (
        <div className="flex items-start gap-2">
          <Textarea
            {...control}
            value={text}
            rows={1}
            onChange={(event) => {
              setText(event.target.value)
              setError(null)
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              submit(text)
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text")
              if (text.trim() || !/\n\s*\S/.test(pasted.trim())) return
              event.preventDefault()
              submit(pasted)
            }}
            placeholder="allow tcp 10.0.0.0/8 any 443"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="max-h-60 min-h-10 overflow-auto font-mono md:text-sm"
          />
          <Button type="button" className="h-10" onClick={() => submit(text)}>
            Add
          </Button>
        </div>
      )}
    </Field>
  )
}
