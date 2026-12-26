"use client"

import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type Ref,
} from "react"

type Field = HTMLInputElement | HTMLTextAreaElement

declare global {
  interface Window {
    // filled by EARLY_INPUT until the page has started
    earlyText?: WeakMap<EventTarget, string> | null
  }
}

interface Controlled<E extends Field> {
  value?: unknown
  onChange?: (event: ChangeEvent<E>) => void
}

const never = () => () => {}
// a textarea reports line feeds whatever it was given
const asShown = (text: string) => text.replace(/\r\n?/g, "\n")

// text typed before the page took the field over stays in it, and react never hears of it
export function useEarlyText<E extends Field>({ value, onChange }: Controlled<E>, ref?: Ref<E>) {
  const field = useRef<E | null>(null)
  const change = useRef(onChange)
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  const [served] = useState(hydrating && typeof value === "string" ? asShown(value) : null)

  useLayoutEffect(() => {
    change.current = onChange
  })

  useEffect(() => {
    const target = field.current
    // react has already put a filled textarea back, so what was typed is noted elsewhere
    const typed = (target && window.earlyText?.get(target)) ?? target?.value
    if (served === null || !target || typed === undefined || typed === served) return
    // the state behind the field listens only once every effect of this commit has run
    const timer = setTimeout(() => {
      // a redraw in between puts the old text back
      target.value = typed
      change.current?.({ target, currentTarget: target } as ChangeEvent<E>)
    })
    return () => clearTimeout(timer)
  }, [served])

  useImperativeHandle(ref, () => field.current as E, [])
  return field
}
