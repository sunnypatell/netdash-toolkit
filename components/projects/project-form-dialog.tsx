"use client"

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"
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

export interface ProjectFormValues {
  name: string
  description: string
  tags: string[]
}

interface ProjectFormDialogProps {
  mode: "create" | "edit"
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: ProjectFormValues
  onSubmit: (values: ProjectFormValues) => Promise<void>
  // the trigger can be hidden by the time this closes, so the caller decides where focus goes
  onCloseAutoFocus?: (event: Event) => void
  children?: ReactNode
}

const COPY = {
  create: {
    title: "New project",
    description: "Group the results you save from tools, so you can come back to them.",
    submit: "Create project",
  },
  edit: {
    title: "Edit project",
    description: "Rename it, or change its notes and tags.",
    submit: "Save changes",
  },
}

export function ProjectFormDialog({
  mode,
  open,
  onOpenChange,
  initial,
  onSubmit,
  onCloseAutoFocus,
  children,
}: ProjectFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {children && <DialogTrigger asChild>{children}</DialogTrigger>}
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        {/* mounted per open, so an edit always starts from the project as it is now */}
        <ProjectForm
          mode={mode}
          initial={initial}
          onSubmit={onSubmit}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function ProjectForm({
  mode,
  initial,
  onSubmit,
  onCancel,
}: {
  mode: "create" | "edit"
  initial?: ProjectFormValues
  onSubmit: (values: ProjectFormValues) => Promise<void>
  onCancel: () => void
}) {
  const [name, setName] = useState(initial?.name ?? "")
  const [description, setDescription] = useState(initial?.description ?? "")
  const [tags, setTags] = useState(initial?.tags.join(", ") ?? "")
  const [nameMissing, setNameMissing] = useState(false)
  const [saving, setSaving] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const copy = COPY[mode]

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setNameMissing(true)
      nameRef.current?.focus()
      return
    }
    setSaving(true)
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim(),
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          ref={nameRef}
          placeholder="My network project"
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
            Give the project a name
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>Description</Label>
        <Textarea
          id={`${id}-description`}
          placeholder="What this project covers"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-tags`}>Tags</Label>
        <Input
          id={`${id}-tags`}
          placeholder="datacenter, production"
          value={tags}
          autoComplete="off"
          aria-describedby={`${id}-tags-hint`}
          onChange={(e) => setTags(e.target.value)}
        />
        <p id={`${id}-tags-hint`} className="text-muted-foreground text-xs">
          Separate tags with commas
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {copy.submit}
        </Button>
      </DialogFooter>
    </form>
  )
}
