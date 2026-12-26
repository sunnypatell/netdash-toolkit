import { searchTools, tools, type ToolDefinition } from "@/lib/tool-registry"

const SHOWN = 6

// "/tools/subnet-calc/" and "/dns_lookup.html" both say what someone was after
export function wordsInPath(pathname: string): string {
  let path = pathname
  try {
    path = decodeURIComponent(pathname)
  } catch {
    // a stray % is still readable as typed
  }
  return path
    .toLowerCase()
    .replace(/\.(?:html?|php|aspx?)$/, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word && word !== "tools" && word !== "tool")
    .join(" ")
}

export function suggestTools(words: string): { tools: ToolDefinition[]; matched: boolean } {
  const whole = searchTools(words)
  if (whole.length > 0) return { tools: whole.slice(0, SHOWN), matched: true }
  const parts = words.split(" ").filter((word) => word.length > 2)
  const any = [...new Set(parts.flatMap((word) => searchTools(word)))]
  if (any.length > 0) return { tools: any.slice(0, SHOWN), matched: true }
  return { tools: tools.filter((tool) => tool.popular).slice(0, SHOWN), matched: false }
}
