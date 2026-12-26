import { existsSync } from "node:fs"
import { join } from "node:path"
import type { ComponentType } from "react"

const TOOLS = join(process.cwd(), "components", "tools")

export function toolModulePath(slug: string): string {
  const file = join(TOOLS, `${slug}.tsx`)
  return existsSync(file) ? file : join(TOOLS, slug, "index.tsx")
}

// a tool module exports one component, whatever it is called
export async function loadTool(slug: string): Promise<{ default: ComponentType }> {
  const mod = (await import(/* @vite-ignore */ toolModulePath(slug))) as Record<string, unknown>
  const component = mod.default ?? Object.values(mod).find((value) => typeof value === "function")
  if (!component) throw new Error(`${slug} exports no component`)
  return { default: component as ComponentType }
}
