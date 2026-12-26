import { useState } from "react"

// a dialog opened from state has no trigger, so it hands focus back to whatever had it before
export function useReturnFocus(fallback?: string) {
  const [opener] = useState(() => document.activeElement)
  return (event: Event) => {
    event.preventDefault()
    const target = opener?.isConnected || !fallback ? opener : document.querySelector(fallback)
    if (target instanceof HTMLElement) target.focus()
  }
}
