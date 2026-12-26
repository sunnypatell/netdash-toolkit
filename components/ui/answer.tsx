"use client"

import type { ReactNode } from "react"
import { useSettledText } from "@/components/use-settled-text"
import { cn } from "@/lib/utils"

interface AnswerProps {
  children: ReactNode
  // the same sentence as plain text, spoken once typing stops
  spoken: string
  className?: string
}

// the result in one sentence, above everything that backs it up
export function Answer({ children, spoken, className }: AnswerProps) {
  const settled = useSettledText(spoken)
  return (
    <div className={cn("text-lg text-pretty", className)}>
      {children}
      <span role="status" className="sr-only">
        {settled}
      </span>
    </div>
  )
}
