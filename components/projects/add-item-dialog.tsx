"use client"

import { useId, useRef, useState, type FormEvent } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ProjectItem } from "@/contexts/project-context"
import type { ProjectItemType } from "@/lib/tool-registry"
import { ITEM_KINDS } from "./item-kind"

export type NewItem = Omit<ProjectItem, "id" | "createdAt">

export function AddItemDialog({ onAdd }: { onAdd: (item: NewItem) => Promise<boolean> }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus aria-hidden="true" />
          Add item
        </Button>
      </DialogTrigger>
      <DialogContent>
        <AddItemForm
          onCancel={() => setOpen(false)}
          onAdd={async (item) => {
            if (await onAdd(item)) setOpen(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function AddItemForm({
  onAdd,
  onCancel,
}: {
  onAdd: (item: NewItem) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState("")
  const [type, setType] = useState<string>("other")
  const [data, setData] = useState("")
  const [notes, setNotes] = useState("")
  const [nameMissing, setNameMissing] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const id = useId()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setNameMissing(true)
      nameRef.current?.focus()
      return
    }
    let parsed: Record<string, unknown> = {}
    if (data.trim()) {
      try {
        const value: unknown = JSON.parse(data)
        parsed =
          typeof value === "object" && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : { value }
      } catch {
        parsed = { raw: data }
      }
    }
    await onAdd({
      type: type as ProjectItemType,
      name: name.trim(),
      data: parsed,
      notes: notes.trim() || undefined,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Add an item</DialogTitle>
        <DialogDescription>
          For something no tool saved: a note, a config from elsewhere, a result to keep.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          ref={nameRef}
          placeholder="Core switch uplinks"
          value={name}
          autoComplete="off"
          aria-invalid={nameMissing || undefined}
          aria-describedby={nameMissing ? `${id}-name-error` : undefined}
          onChange={(e) => {
            setName(e.target.value)
            if (e.target.value.trim()) setNameMissing(false)
          }}
        />
        {nameMissing && (
          <p id={`${id}-name-error`} role="alert" className="text-destructive text-sm">
            Give the item a name
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-type`}>Tool</Label>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger id={`${id}-type`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ITEM_KINDS.map((kind) => (
              <SelectItem key={kind.type} value={kind.type}>
                {kind.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-data`}>Data</Label>
        <Textarea
          id={`${id}-data`}
          placeholder='{"network": "192.168.1.0/24"}'
          className="min-h-[100px] font-mono"
          value={data}
          aria-describedby={`${id}-data-hint`}
          onChange={(e) => setData(e.target.value)}
        />
        <p id={`${id}-data-hint`} className="text-muted-foreground text-xs">
          JSON is shown as fields; anything else is kept as text
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notes (optional)</Label>
        <Textarea id={`${id}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">Add item</Button>
      </DialogFooter>
    </form>
  )
}
