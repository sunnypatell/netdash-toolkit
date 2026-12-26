import { cp, rm } from "node:fs/promises"

const root = new URL("../../", import.meta.url)
const target = new URL("public/docs/", root)

await rm(target, { recursive: true, force: true })
await cp(new URL("docs/dist/", root), target, { recursive: true })
