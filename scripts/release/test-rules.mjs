// pnpm test:rules: runs tests/rules against the firestore emulator. needs java 25, not firebase-tools
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream, createWriteStream, existsSync } from "node:fs"
import { mkdir, rename, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { homedir } from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { setTimeout as sleep } from "node:timers/promises"

const VERSION = "1.23.0"
const SHA256 = "05fc86a1b77fd2c2cb145b54a23755a48fdd990699aff2916b8d560bff55867a"
const MIN_JAVA = 25

const name = `cloud-firestore-emulator-v${VERSION}.jar`
const url = `https://storage.googleapis.com/firebase-preview-drop/emulator/${name}`
// firebase-tools keeps its emulators here too, so either one can reuse the other's download
const cacheDir = path.join(homedir(), ".cache", "firebase", "emulators")
const jar = path.join(cacheDir, name)

function fail(message) {
  console.error(message)
  process.exit(1)
}

async function sha256(file) {
  const hash = createHash("sha256")
  await pipeline(createReadStream(file), hash)
  return hash.digest("hex")
}

async function ensureJar() {
  if (existsSync(jar) && (await sha256(jar)) === SHA256) return
  console.log(`Downloading ${name}`)
  await mkdir(cacheDir, { recursive: true })
  const partial = `${jar}.${process.pid}`
  const response = await fetch(url)
  if (!response.ok) fail(`Could not download the emulator: ${url} answered ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  const actual = await sha256(partial)
  if (actual !== SHA256) {
    await rm(partial)
    fail(`The emulator download does not match its pinned sha256. Got ${actual}`)
  }
  await rename(partial, jar)
}

function findJava() {
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, "bin", "java") : "java"
  const { error, stderr } = spawnSync(java, ["-version"], { encoding: "utf8" })
  if (error) fail(`Java ${MIN_JAVA} or later is needed to run the firestore emulator`)
  const major = Number(/version "(\d+)/.exec(stderr)?.[1])
  if (major < MIN_JAVA) {
    fail(`The firestore emulator needs Java ${MIN_JAVA} or later. ${java} is Java ${major}`)
  }
  return java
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

const java = findJava()
await ensureJar()

const host = `127.0.0.1:${await freePort()}`
const [address, port] = host.split(":")
const emulator = spawn(java, ["-jar", jar, "--host", address, "--port", port], {
  stdio: ["ignore", "ignore", "pipe"],
})
process.on("exit", () => emulator.kill())
// it logs a stack trace for every client that hangs up, so only show this if it never starts
let log = ""
emulator.stderr.on("data", (chunk) => (log = (log + chunk).slice(-4000)))

const isUp = () =>
  fetch(`http://${host}`).then(
    (response) => response.ok,
    () => false
  )
for (let tries = 0; !(await isUp()); tries++) {
  if (emulator.exitCode !== null || tries === 60) {
    fail(`The firestore emulator did not start\n${log}`)
  }
  await sleep(500)
}

const vitest = path.join(
  path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs"
)
const tests = spawn(
  process.execPath,
  [vitest, "run", "--config", "vitest.rules.config.mts", ...process.argv.slice(2)],
  { stdio: "inherit", env: { ...process.env, FIRESTORE_EMULATOR_HOST: host } }
)
tests.on("exit", (code) => process.exit(code ?? 1))
