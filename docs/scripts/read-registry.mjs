import { registerHooks } from "node:module"

const ROOT = new URL("../../", import.meta.url)

// node runs the typescript itself and only needs to be told what the app's `@/` alias means
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith("@/")) return next(specifier, context)
    const file = new URL(`${specifier.slice(2)}.ts`, ROOT)
    return { ...next(file.href, context), format: "module-typescript" }
  },
})

export const { categories, tools, isOffline } = await import("@/lib/tool-registry")
export const { serviceFor } = await import("@/lib/net/services")

export const inCategory = (id) => tools.filter((tool) => tool.category === id)
