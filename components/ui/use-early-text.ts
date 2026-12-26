"use client"

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useSyncExternalStore,
  type ChangeEvent,
  type Ref,
} from "react"

type Field = HTMLInputElement | HTMLTextAreaElement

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
  const hydrating = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  const first = useRef({ value, onChange, hydrating })

  useEffect(() => {
    const { value, onChange, hydrating } = first.current
    const target = field.current
    if (!hydrating || !target || typeof value !== "string") return
    if (target.value !== asShown(value))
      onChange?.({ target, currentTarget: target } as ChangeEvent<E>)
  }, [])

  useImperativeHandle(ref, () => field.current as E, [])
  return field
}
