"use client"

import { createContext, useContext } from "react"
import type { LucideIcon } from "lucide-react"
import type React from "react"

// the shell fills this with the tool's privacy note, so it reads under the title instead of above it
export const ToolHeaderNote = createContext<React.ReactNode>(null)

interface ToolHeaderProps {
  icon: LucideIcon
  title: string
  description: string
  actions?: React.ReactNode
}

export function ToolHeader({ icon: Icon, title, description, actions }: ToolHeaderProps) {
  const note = useContext(ToolHeaderNote)
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="flex min-w-0 items-start gap-3">
        <Icon
          className="text-muted-foreground mt-1 hidden size-6 shrink-0 sm:block"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-balance">{title}</h1>
          <p className="text-muted-foreground mt-1 max-w-3xl text-sm text-pretty">{description}</p>
          {note && <div className="mt-1.5">{note}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">{actions}</div>}
    </div>
  )
}
