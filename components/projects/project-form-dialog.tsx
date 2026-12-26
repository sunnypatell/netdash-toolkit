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
import { DESCRIPTION_MAX, NAME_MAX, cleanTags, type NewProject } from "@/lib/projects/model"

interface ProjectFormDialogProps {
  mode: "create" | "edit"
  initial?: NewProject
  // false keeps the dialog open, with what was typed still in it
  onSubmit: (values: NewProject) => Promise<boolean>
  // the trigger can be hidden by the time this closes, so the caller decides where focus goes
  onCloseAutoFocus?: (event: Event) => void
  children: ReactNode
}

const COPY = {
  create: {
    title: "New project",
    description: "One place for the results of a site, a ticket or an investigation.",
    submit: "Create project",
  },
  edit: { title: "Edit project", description: "Its name, notes and tags.", submit: "Save" },
}

export function ProjectFormDialog({
  mode,
  initial,
  onSubmit,
  onCloseAutoFocus,
  children,
}: ProjectFormDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {/* mounted per open, so an edit always starts from the project as it is now */}
        <ProjectForm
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

function ProjectForm({
  mode,
  initial,
  onSubmit,
  onCancel,
}: Pick<ProjectFormDialogProps, "mode" | "initial" | "onSubmit"> & { onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "")
  const [description, setDescription] = useState(initial?.description ?? "")
  const [tags, setTags] = useState(initial?.tags.join(", ") ?? "")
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
    const saved = await onSubmit({ name, description, tags: cleanTags(tags.split(",")) })
    if (!saved) setBusy(false)
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <Field
        label="Name"
        error={nameMissing ? "Give the project a name, for example Site A." : null}
      >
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
      <Field label="Notes (optional)">
        {(control) => (
          <Textarea
            {...control}
            className="max-h-[40dvh]"
            maxLength={DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        )}
      </Field>
      <Field label="Tags (optional)" hint="Separate them with commas">
        {(control) => (
          <Input
            {...control}
            autoComplete="off"
            placeholder="datacenter, production"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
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
