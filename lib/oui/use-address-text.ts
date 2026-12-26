"use client"

import { useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"

const LONGEST_IN_LINK = 100

// one line can be shared as a link; a pasted table is somebody's device list and stays in the page
export function useAddressText(): [string, (text: string) => void] {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      // links saved before single and list became one field
      mac: parseAsString,
      tab: parseAsString,
      offline: parseAsString,
    },
    { history: "replace" }
  )
  const [pasted, setPasted] = useState<string | null>(null)

  const setText = (text: string) => {
    const linkable = !/[\r\n]/.test(text) && text.length <= LONGEST_IN_LINK
    setPasted(linkable ? null : text)
    void setQuery({ q: linkable && text ? text : null, mac: null, tab: null, offline: null })
  }
  return [pasted ?? query.q ?? query.mac ?? "", setText]
}
