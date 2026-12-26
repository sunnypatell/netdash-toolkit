import { spawn, type ChildProcess } from "child_process"
import { existsSync } from "fs"
import { Failure, cancelled } from "./failure"
import { limiter } from "./limits"

const MAX_OUTPUT = 4_000_000
const processes = limiter(48)
const children = new Set<ChildProcess>()

export type Tool =
  "ping" | "ping6" | "arp" | "ndp" | "ip" | "netsh" | "route" | "netstat" | "tasklist" | "lsof"

const UNIX_PATHS: Partial<Record<Tool, string[]>> = {
  ping: ["/sbin/ping", "/bin/ping", "/usr/bin/ping", "/usr/sbin/ping"],
  ping6: ["/sbin/ping6", "/usr/sbin/ping6"],
  arp: ["/usr/sbin/arp", "/sbin/arp"],
  ndp: ["/usr/sbin/ndp"],
  ip: ["/usr/sbin/ip", "/sbin/ip", "/usr/bin/ip", "/bin/ip"],
  route: ["/sbin/route", "/usr/sbin/route"],
  lsof: ["/usr/sbin/lsof", "/usr/bin/lsof"],
}

const WINDOWS_BINARIES: Partial<Record<Tool, string>> = {
  ping: "PING.EXE",
  arp: "ARP.EXE",
  netsh: "netsh.exe",
  route: "ROUTE.EXE",
  netstat: "NETSTAT.EXE",
  tasklist: "tasklist.exe",
}

// null on windows when system32 lacks it: a bare name would also be looked up in the current folder
export function resolveCommandPath(
  tool: Tool,
  platform: string,
  exists: (candidate: string) => boolean,
  systemRoot?: string
): string | null {
  if (platform === "win32") {
    const binary = WINDOWS_BINARIES[tool]
    if (!binary || !systemRoot) return null
    const candidate = `${systemRoot.replace(/[\\/]+$/, "")}\\System32\\${binary}`
    return exists(candidate) ? candidate : null
  }
  return UNIX_PATHS[tool]?.find(exists) ?? tool
}

// english output, and none of the libraries an appimage puts in front of the system's own
export function toolEnvironment(env: NodeJS.ProcessEnv, platform: string): NodeJS.ProcessEnv {
  if (platform === "win32") return env
  const clean: NodeJS.ProcessEnv = { ...env, LC_ALL: "C", LANGUAGE: "" }
  delete clean.LD_LIBRARY_PATH
  delete clean.LD_PRELOAD
  return clean
}

const INSTALL_HINT: Partial<Record<Tool, string>> = {
  ping: " On Debian and Ubuntu it is in the iputils-ping package.",
}

function missing(tool: Tool): Failure {
  const hint = process.platform === "linux" ? (INSTALL_HINT[tool] ?? "") : ""
  return new Failure("missing-tool", `This system has no ${tool} command.${hint}`)
}

export interface ToolOutput {
  stdout: string
  stderr: string
  elapsed: number
}

export interface ToolOptions {
  signal: AbortSignal
  timeoutMs: number
  // stops the tool as soon as it has said what was needed
  enough?: (stdout: string) => boolean
}

// no shell; exit codes are ignored, since ping, lsof and arp use non-zero ones for ordinary answers
export function runTool(tool: Tool, args: string[], options: ToolOptions): Promise<ToolOutput> {
  const { signal, timeoutMs, enough } = options
  const command = resolveCommandPath(tool, process.platform, existsSync, process.env.SystemRoot)
  if (!command) return Promise.reject(missing(tool))

  return processes(
    () =>
      new Promise<ToolOutput>((resolve, reject) => {
        const started = performance.now()
        const child = spawn(command, args, {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: toolEnvironment(process.env, process.platform),
        })
        children.add(child)
        // windows tools write the console codepage; one character per byte keeps the digits intact
        const encoding = process.platform === "win32" ? "latin1" : "utf8"
        child.stdout.setEncoding(encoding)
        child.stderr.setEncoding(encoding)
        let stdout = ""
        let stderr = ""

        const settle = (finish: () => void) => {
          clearTimeout(deadline)
          signal.removeEventListener("abort", stop)
          children.delete(child)
          child.kill("SIGKILL")
          finish()
        }
        const done = () =>
          settle(() => resolve({ stdout, stderr, elapsed: performance.now() - started }))
        const stop = () => settle(() => reject(cancelled()))
        const deadline = setTimeout(done, timeoutMs)

        signal.addEventListener("abort", stop, { once: true })
        child.stdout.on("data", (text: string) => {
          if (stdout.length < MAX_OUTPUT) stdout += text
          if (enough?.(stdout)) done()
        })
        child.stderr.on("data", (text: string) => {
          if (stderr.length < MAX_OUTPUT) stderr += text
        })
        child.on("error", (error: NodeJS.ErrnoException) =>
          settle(() =>
            reject(
              error.code === "ENOENT"
                ? missing(tool)
                : new Failure("denied", `The system refused to run ${tool} (${error.code}).`)
            )
          )
        )
        child.on("close", done)
      }),
    signal
  )
}

// on quit: running tools would otherwise outlive the window that asked for them
export function killTools(): void {
  for (const child of children) child.kill("SIGKILL")
  children.clear()
}
