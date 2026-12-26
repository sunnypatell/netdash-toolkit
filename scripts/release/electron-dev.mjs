// pnpm electron:dev: next's dev server and the electron shell, stopped together
import { spawn, spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { setTimeout as sleep } from "node:timers/promises"

const require = createRequire(import.meta.url)
const APP_URL = "http://localhost:3000"
const env = { ...process.env, NODE_ENV: "development" }

const isUp = () =>
  fetch(APP_URL).then(
    () => true,
    () => false
  )

let server = null
if (!(await isUp())) {
  const next = require.resolve("next/dist/bin/next")
  server = spawn(process.execPath, [next, "dev"], { env, stdio: "inherit" })
  while (!(await isUp())) {
    if (server.exitCode !== null) process.exit(server.exitCode || 1)
    await sleep(500)
  }
}

function stop(code) {
  server?.kill()
  process.exit(code)
}

const compile = spawnSync("pnpm electron:compile", { shell: true, stdio: "inherit" })
if (compile.status !== 0) stop(1)

const app = spawn(require("electron"), ["."], { env, stdio: "inherit" })
app.on("exit", (code) => stop(code ?? 0))
process.on("SIGINT", () => app.kill())
