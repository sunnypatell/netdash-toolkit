"use client"

import { useState } from "react"
import { Entity } from "@/components/net/entity"
import { Button } from "@/components/ui/button"
import { nameMatches } from "@/lib/x509/names"
import { cn } from "@/lib/utils"

const SHOWN = 24

export function NameList({
  names,
  host,
  linked = false,
}: {
  names: readonly string[]
  // the name that was asked for, so the entry that covers it stands out
  host?: string
  linked?: boolean
}) {
  const [all, setAll] = useState(false)
  const matches = (name: string) => host !== undefined && nameMatches(name, host)
  // the entry that matters is never hidden behind the button
  const sorted = host ? [...names].sort((a, b) => Number(matches(b)) - Number(matches(a))) : names
  const visible = all ? sorted : sorted.slice(0, SHOWN)
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {visible.map((name) => (
          <li key={name} className="min-w-0">
            {linked ? (
              <Entity
                value={name.replace(/^\*\./, "")}
                className={cn(matches(name) && "font-semibold")}
              >
                {name}
              </Entity>
            ) : (
              <span className="font-mono break-all">{name}</span>
            )}
            {matches(name) && <span className="text-muted-foreground"> covers {host}</span>}
          </li>
        ))}
      </ul>
      {names.length > SHOWN && (
        <Button type="button" variant="outline" size="sm" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${names.length}`}
        </Button>
      )}
    </div>
  )
}
