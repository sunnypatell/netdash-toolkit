// pnpm electron:smoke: starts the packed app in release/ and checks that it works
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

const TIMEOUT_MS = 90_000
const arm = process.arch === "arm64"
const binary = {
  win32: `${arm ? "win-arm64" : "win"}-unpacked/NetDash Toolkit.exe`,
  darwin: `${arm ? "mac-arm64" : "mac"}/NetDash Toolkit.app/Contents/MacOS/NetDash Toolkit`,
  linux: `${arm ? "linux-arm64" : "linux"}-unpacked/netdash-toolkit`,
}[process.platform]
const executable = path.resolve("release", binary)
if (!existsSync(executable)) {
  console.error(`${executable} does not exist. Run pnpm electron:pack first`)
  process.exit(1)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.on("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

// runs in the app's window; interfaces is the one operation that needs no network
const CHECK = `(async () => {
  // a new window lists its address while it still shows about:blank, which has no bridge
  if (location.protocol !== "app:" || document.readyState !== "complete") return null
  const outcome = await window.netdash?.run("interfaces", {}).done
  return { title: document.title, bridge: Boolean(window.netdash), outcome }
})()`

function evaluate(socketUrl, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl)
    const params = { expression, awaitPromise: true, returnByValue: true }
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params }))
    socket.onerror = () => reject(new Error("the window closed its debugging socket"))
    socket.onclose = socket.onerror
    socket.onmessage = ({ data }) => {
      const { id, error, result } = JSON.parse(data)
      if (id !== 1) return
      socket.close()
      // the page can still be navigating
      if (error) return reject(new Error(error.message))
      const { exceptionDetails, result: value } = result
      if (exceptionDetails) reject(new Error(exceptionDetails.exception?.description))
      else resolve(value.value)
    }
  })
}

const profile = await mkdtemp(path.join(tmpdir(), "netdash-smoke-"))
const port = await freePort()
// its own profile, so a copy of the app that is already open neither blocks this nor gets touched
const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`]
// hosted linux runners forbid the user namespaces chromium's sandbox needs
if (process.platform === "linux" && process.env.CI) args.push("--no-sandbox")

const app = spawn(executable, args, { stdio: ["ignore", "inherit", "inherit"] })

async function check() {
  const deadline = Date.now() + TIMEOUT_MS
  let last = "no window opened"
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error(`the app exited with code ${app.exitCode}`)
    await sleep(500)
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
      // the storage migration opens a hidden robots.txt first
      const page = targets.find((t) => t.type === "page" && /^app:(?!.*robots\.txt$)/.test(t.url))
      if (!page) continue
      const state = await evaluate(page.webSocketDebuggerUrl, CHECK)
      if (!state) continue
      if (!state.bridge) throw new Error("window.netdash is missing", { cause: "final" })
      if (!state.outcome?.ok) {
        throw new Error(`interfaces failed: ${JSON.stringify(state.outcome)}`, { cause: "final" })
      }
      return state
    } catch (error) {
      if (error.cause === "final") throw error
      last = error.message
    }
  }
  throw new Error(`gave up after ${TIMEOUT_MS / 1000} s: ${last}`)
}

let failed = false
try {
  const { title, outcome } = await check()
  console.log(`"${title}" opened and listed ${outcome.result.interfaces.length} network interfaces`)
} catch (error) {
  failed = true
  console.error(`The packed app does not work: ${error.message}`)
}

app.kill()
await sleep(1000)
await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {})
process.exit(failed ? 1 : 0)
