"use client"

import { useSyncExternalStore } from "react"

const OFF_KEY = "netdash-slash-off"

let on: boolean | null = null
const listeners = new Set<() => void>()

function read(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) !== "1"
  } catch {
    return true
  }
}

const isOn = () => (on ??= read())

// wcag 2.1.4: speech input can type a bare character by accident, so this one can be turned off
export function setSlashKey(next: boolean) {
  on = next
  try {
    localStorage.setItem(OFF_KEY, next ? "0" : "1")
  } catch {
    // the choice still holds until the tab closes
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useSlashKeyOn = (): boolean => useSyncExternalStore(subscribe, isOn, () => true)

const TAKES_TEXT =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'

// true when "/" was pressed on the page itself, not into something that has a use for it
export function isSlashPress(event: KeyboardEvent): boolean {
  const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing
  if (!isOn() || !bare || event.defaultPrevented) return false
  if (event.key === "/") {
    const target = event.target instanceof Element ? event.target : null
    return !target?.closest(TAKES_TEXT)
  }
  return false
}
