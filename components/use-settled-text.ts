import { useEffect, useState } from "react"

// calculators answer on every keystroke; speech waits until the typing stops
export function useSettledText(text: string, delayMs = 700): string {
  const [settled, setSettled] = useState("")

  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delayMs)
    return () => clearTimeout(timer)
  }, [text, delayMs])

  return settled
}
