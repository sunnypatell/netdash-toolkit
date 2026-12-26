"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Copy, Check } from "lucide-react"
import { cn } from "@/lib/utils"
import { copyText } from "@/lib/clipboard"

interface CopyButtonProps {
  // a function when the text is long enough to be worth building only on a click
  value: string | (() => string)
  // what is being copied, e.g. "network address": 67 buttons all named "Copy to clipboard" told a screen reader nothing
  label?: string
  className?: string
  variant?: "default" | "ghost" | "outline" | "secondary" | "destructive" | "link"
  size?: "default" | "sm" | "lg" | "icon" | "icon-sm"
  disabled?: boolean
  // words beside the icon, for a button that is the main thing to do with a result
  children?: ReactNode
}

export function CopyButton({
  value,
  label,
  className,
  variant = "ghost",
  size = "sm",
  disabled,
  children,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  // copyText, not navigator.clipboard: it carries the execCommand fallback for non-secure contexts
  const handleCopy = useCallback(async () => {
    if (!(await copyText(typeof value === "string" ? value : value()))) {
      toast.error(label ? `Could not copy the ${label}` : "Could not copy", {
        description: "Select the text and copy it with the keyboard instead",
      })
      return
    }
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }, [value, label])

  const name = label ? `Copy ${label}` : "Copy to clipboard"

  return (
    // type="button": inside a form a bare button is a submit, and copying must never submit
    <Button
      type="button"
      variant={variant}
      size={size}
      className={cn("transition-colors duration-200", copied && "text-success", className)}
      onClick={handleCopy}
      disabled={disabled}
      aria-label={children ? undefined : copied ? (label ? `${label} copied` : "Copied") : name}
    >
      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      {children && (copied ? "Copied" : children)}
    </Button>
  )
}
