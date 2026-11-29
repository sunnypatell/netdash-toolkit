"use client"

import { Card, CardContent } from "@/components/ui/card"
import { AlertTriangle, CheckCircle2 } from "lucide-react"

interface WarningListProps {
  title: string
  items: string[]
  emptyLabel?: string
}

export function WarningList({ title, items, emptyLabel }: WarningListProps) {
  if (items.length === 0) {
    if (!emptyLabel) return null
    // not an <Alert>: its role="status" would announce the verdict again beside the ResultCard
    return (
      <div className="border-success/30 bg-success-surface flex items-center gap-2 rounded-md border px-3 py-2">
        <CheckCircle2 className="text-success h-4 w-4" aria-hidden="true" />
        <span className="text-success text-sm">{emptyLabel}</span>
      </div>
    )
  }

  return (
    <Card className="border-warning/30">
      <CardContent className="pt-4">
        <div className="text-warning flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <h3 className="text-sm font-medium">{title}</h3>
        </div>
        <ul className="text-muted-foreground mt-2 list-inside list-disc space-y-1 text-xs">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
