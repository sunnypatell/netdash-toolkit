import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron"
import type { DesktopOp, DesktopOutcome } from "@/types/desktop"
import { CHANNELS } from "../channels"
import { Failure, abortable, toFailure } from "./failure"
import { OPERATIONS, isOperation } from "./operations"
import { killTools } from "./system"

type Trusted = (event: IpcMainInvokeEvent | IpcMainEvent) => boolean

// keyed by window and run, so one page can never stop another's work
const running = new Map<string, AbortController>()
const watched = new WeakSet<WebContents>()

const keyOf = (page: WebContents, id: string) => `${page.id}:${id}`

function stopAll(prefix = ""): void {
  for (const [key, controller] of running) if (key.startsWith(prefix)) controller.abort()
}

// a page that reloads or closes has nobody left to read the answer
function watch(page: WebContents): void {
  if (watched.has(page)) return
  watched.add(page)
  const prefix = `${page.id}:`
  page.once("destroyed", () => stopAll(prefix))
  page.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) stopAll(prefix)
  })
}

async function run<K extends DesktopOp>(
  page: WebContents,
  id: string,
  op: K,
  args: Record<string, unknown>
): Promise<DesktopOutcome<K>> {
  const key = keyOf(page, id)
  if (running.has(key))
    return { ok: false, error: { code: "invalid", message: "Already running." } }
  const controller = new AbortController()
  const { signal } = controller
  running.set(key, controller)
  watch(page)
  try {
    const emit = (event: unknown) => {
      if (!signal.aborted && !page.isDestroyed()) page.send(CHANNELS.event, id, event)
    }
    const result = await abortable(OPERATIONS[op](args, { signal, emit }), signal)
    return { ok: true, result }
  } catch (error) {
    const { code, message } = toFailure(error)
    return { ok: false, error: { code, message } }
  } finally {
    // whatever is still open belongs to an operation that has already answered
    controller.abort()
    running.delete(key)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function registerNetwork(isTrusted: Trusted): void {
  ipcMain.handle(CHANNELS.run, (event, id: unknown, op: unknown, args: unknown) => {
    if (!isTrusted(event)) throw new Error("This page may not use the network operations.")
    if (
      typeof id !== "string" ||
      !/^[\w-]{1,64}$/.test(id) ||
      !isOperation(op) ||
      !isRecord(args)
    ) {
      const error = new Failure("invalid", "That is not an operation this app has.")
      return { ok: false, error: { code: error.code, message: error.message } }
    }
    return run(event.sender, id, op, args)
  })
  ipcMain.on(CHANNELS.cancel, (event, id: unknown) => {
    if (isTrusted(event) && typeof id === "string") running.get(keyOf(event.sender, id))?.abort()
  })
}

export function shutdownNetwork(): void {
  stopAll()
  killTools()
}
