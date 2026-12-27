import { useState } from "react"

// past this a link breaks in chat apps and mail clients
const LONGEST_IN_LINK = 1500

// short text lives in the url, so it can be shared. a long paste stays in the page
export function useLinkedText(
  linked: string,
  link: (text: string) => void
): { text: string; setText: (text: string) => void; unlinked: boolean } {
  const [long, setLong] = useState<string | null>(null)
  // a long paste leaves an empty link behind, so a new link still replaces it
  const held = linked === "" ? long : null
  return {
    text: held ?? linked,
    unlinked: held !== null,
    setText: (text) => {
      const fits = encodeURIComponent(text).length <= LONGEST_IN_LINK
      setLong(fits ? null : text)
      link(fits ? text : "")
    },
  }
}
