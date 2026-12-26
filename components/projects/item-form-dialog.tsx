"use client"

import { useRef, useState, type FormEvent, type ReactNode } from "react"
import { BusyButton } from "@/components/ui/busy-button"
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
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { DESCRIPTION_MAX, NAME_MAX } from "@/lib/projects/model"

export interface ItemFormValues {
  name: string
  notes: string
}

interface ItemFormDialogProps {
  mode: "add" | "edit"
  initial?: ItemFormValues
  // false keeps the dialog open, with what was typed still in it
  onSubmit: (values: ItemFormValues) => Promise<boolean>
  children: ReactNode
}

const COPY = {
  add: {
    title: "Add a note",
    description: "For what no tool saved: a config, a ticket number, a decision.",
    submit: "Add note",
  },
  edit: {
    title: "Rename or annotate",
    description: "The saved result stays as it is.",
    submit: "Save",
  },
}

export function ItemFormDialog({ mode, initial, onSubmit, children }: ItemFormDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <ItemForm
          mode={mode}
          initial={initial}
          onSubmit={async (values) => {
            const saved = await onSubmit(values)
            if (saved) setOpen(false)
            return saved
          }}
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function ItemForm({
  mode,
  initial,
  onSubmit,
  onCancel,
}: Omit<ItemFormDialogProps, "children"> & { onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "")
  const [notes, setNotes] = useState(initial?.notes ?? "")
  const [nameMissing, setNameMissing] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const copy = COPY[mode]

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setNameMissing(true)
      nameRef.current?.focus()
      return
    }
    setBusy(true)
    if (!(await onSubmit({ name, notes }))) setBusy(false)
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <Field label="Name" error={nameMissing ? "Give it a name, for example Core uplinks." : null}>
        {(control) => (
          <Input
            {...control}
            ref={nameRef}
            autoComplete="off"
            maxLength={NAME_MAX}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameMissing(false)
            }}
          />
        )}
      </Field>
      <Field label={mode === "add" ? "Text" : "Notes"}>
        {(control) => (
          <Textarea
            {...control}
            className="max-h-[40dvh] min-h-32"
            maxLength={DESCRIPTION_MAX}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <BusyButton type="submit" busy={busy}>
          {copy.submit}
        </BusyButton>
      </DialogFooter>
    </form>
  )
}
