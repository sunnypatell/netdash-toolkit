import type { ComponentProps } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type BusyButtonProps = ComponentProps<typeof Button> & { busy: boolean }

// not disabled while it works: that drops the focus, and an error would leave the keyboard nowhere
export function BusyButton({ busy, className, onClick, ...props }: BusyButtonProps) {
  return (
    <Button
      {...props}
      aria-disabled={busy || undefined}
      className={cn("aria-disabled:cursor-default aria-disabled:opacity-50", className)}
      onClick={(event) => (busy ? event.preventDefault() : onClick?.(event))}
    />
  )
}
