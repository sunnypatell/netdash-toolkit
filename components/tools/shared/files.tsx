"use client"

import { useRef, useState, type DragEvent } from "react"
import { FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"

// spread `target` on the area that takes a drop. text dragged into a field still lands in the field
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false)
  return {
    over,
    target: {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop: (event: DragEvent) => {
        setOver(false)
        const files = [...event.dataTransfer.files]
        if (files.length === 0) return
        event.preventDefault()
        onFiles(files)
      },
    },
  }
}

interface OpenFilesProps {
  label: string
  onFiles: (files: File[]) => void
  multiple?: boolean
  accept?: string
}

export function OpenFiles({ label, onFiles, multiple, accept }: OpenFilesProps) {
  const picker = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        multiple={multiple}
        accept={accept}
        aria-label={label}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])])
          // the same file again is still a change
          event.target.value = ""
        }}
      />
      <Button type="button" variant="outline" onClick={() => picker.current?.click()}>
        <FolderOpen aria-hidden="true" />
        {label}
      </Button>
    </>
  )
}
