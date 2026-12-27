// pasted text is private or long, so it goes to the next page in memory and never in an address

let waiting: { slug: string; text: string } | null = null
const listeners = new Set<() => void>()

// sent once the router has written an address
export const ROUTED = "netdash:routed"

// call it before the move: a tool that writes to its address in the same turn as the router loses it
export function handOff(slug: string, text: string): void {
  const arrive = () => {
    waiting = { slug, text }
    for (const listener of listeners) listener()
  }
  window.addEventListener(ROUTED, () => setTimeout(arrive, 0), { once: true })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const FIELD = "textarea:not([readonly]):not([disabled])"

// a controlled field only notices a value set through the prototype and followed by an input event
function fill(field: HTMLTextAreaElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, text)
  field.dispatchEvent(new Event("input", { bubbles: true }))
}

// puts waiting text into the first text field under root, once a lazily loaded tool has one
export function receiveHandOff(slug: string, root: HTMLElement): () => void {
  let observer: MutationObserver | null = null
  const deliver = (): boolean => {
    if (waiting?.slug !== slug) return true
    const field = root.querySelector<HTMLTextAreaElement>(FIELD)
    if (!field) return false
    const { text } = waiting
    waiting = null
    fill(field, text)
    return true
  }
  const start = () => {
    observer?.disconnect()
    if (deliver()) return
    observer = new MutationObserver(() => {
      if (deliver()) observer?.disconnect()
    })
    observer.observe(root, { childList: true, subtree: true })
  }
  start()
  const unsubscribe = subscribe(start)
  return () => {
    observer?.disconnect()
    unsubscribe()
  }
}
