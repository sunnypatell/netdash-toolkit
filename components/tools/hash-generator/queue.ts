import { startWorker, type ToolWorker } from "@/components/tools/shared/start-worker"
import type { HashReply, HashRequest } from "@/components/tools/shared/tool.worker"
import { hashBlob, type HashName } from "@/lib/hash"

export interface HashJob extends HashRequest {
  id: string
  name: HashName
}

export type JobState =
  | { status: "waiting" | "stopped"; bytes: 0 }
  | { status: "running"; bytes: number }
  | { status: "done"; bytes: number; hex: string }
  | { status: "failed"; bytes: 0 }

export type JobStates = Readonly<Record<string, JobState>>

const PUBLISH_MS = 120

// one worker per algorithm and file, so a large file takes as long as its slowest hash and not the sum
export class HashQueue {
  private states: Record<string, JobState> = {}
  private published: JobStates = {}
  private readonly listeners = new Set<() => void>()
  private readonly running = new Map<string, AbortController>()
  private waiting: HashJob[] = []
  private idle: ToolWorker[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private useWorkers = typeof Worker !== "undefined"

  // the page is prerendered, where there is no navigator
  private readonly limit = Math.min(
    Math.max((globalThis.navigator?.hardwareConcurrency || 4) - 1, 1),
    8
  )

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.close()
    }
  }

  readonly snapshot = () => this.published

  // starts what is new, drops what is no longer wanted, and leaves the rest running
  sync(jobs: readonly HashJob[]): void {
    const wanted = new Set(jobs.map((job) => job.id))
    let changed = false
    this.waiting = this.waiting.filter((job) => wanted.has(job.id))
    for (const [id, controller] of this.running) if (!wanted.has(id)) controller.abort()
    for (const id of Object.keys(this.states)) {
      if (wanted.has(id)) continue
      delete this.states[id]
      changed = true
    }
    for (const job of jobs) {
      if (this.states[job.id]) continue
      this.states[job.id] = { status: "waiting", bytes: 0 }
      this.waiting.push(job)
      changed = true
    }
    if (!changed) return
    this.publish()
    this.pump()
  }

  stop(): void {
    for (const job of this.waiting) this.states[job.id] = { status: "stopped", bytes: 0 }
    this.waiting = []
    for (const [id, controller] of this.running) {
      this.states[id] = { status: "stopped", bytes: 0 }
      controller.abort()
    }
    this.publish()
  }

  resume(jobs: readonly HashJob[]): void {
    for (const { id } of jobs) if (this.states[id]?.status === "stopped") delete this.states[id]
    this.sync(jobs)
  }

  private close(): void {
    for (const controller of this.running.values()) controller.abort()
    for (const worker of this.idle) worker.terminate()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.idle = []
    this.waiting = []
    this.states = {}
    this.published = {}
  }

  private publish(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.published = { ...this.states }
    for (const listener of this.listeners) listener()
  }

  private pump(): void {
    while (this.running.size < this.limit && this.waiting.length > 0) {
      void this.run(this.waiting.shift()!)
    }
  }

  private async run(job: HashJob): Promise<void> {
    const controller = new AbortController()
    this.running.set(job.id, controller)
    this.states[job.id] = { status: "running", bytes: 0 }
    const { signal } = controller
    const progress = (bytes: number) => {
      if (signal.aborted) return
      this.states[job.id] = { status: "running", bytes }
      this.timer ??= setTimeout(() => this.publish(), PUBLISH_MS)
    }
    let result: JobState
    try {
      result = { status: "done", bytes: job.file.size, hex: await this.hash(job, progress, signal) }
    } catch {
      result = { status: "failed", bytes: 0 }
    }
    // a job started again under the same id has its own controller
    if (this.running.get(job.id) === controller) this.running.delete(job.id)
    if (!signal.aborted) {
      this.states[job.id] = result
      this.publish()
    }
    this.pump()
  }

  private hash(job: HashJob, progress: (bytes: number) => void, signal: AbortSignal) {
    const here = () => hashBlob(job.file, job.name, { key: job.key, onProgress: progress, signal })
    const worker = this.useWorkers ? this.worker() : null
    if (!worker) return here()

    return new Promise<string>((resolve, reject) => {
      const giveUp = () => {
        worker.terminate()
        reject(new Error("stopped"))
      }
      const release = () => {
        signal.removeEventListener("abort", giveUp)
        worker.onmessage = null
        worker.onerror = null
        this.idle.push(worker)
      }
      signal.addEventListener("abort", giveUp, { once: true })
      worker.onmessage = ({ data }: MessageEvent<HashReply>) => {
        if ("bytes" in data) return progress(data.bytes)
        release()
        if ("hex" in data) resolve(data.hex)
        else reject(new Error("unreadable"))
      }
      // the script itself did not load: the page still works, only less smoothly
      worker.onerror = () => {
        signal.removeEventListener("abort", giveUp)
        worker.terminate()
        this.useWorkers = false
        here().then(resolve, reject)
      }
      const { file, name, key } = job
      worker.postMessage({ hash: { file, name, key } })
    })
  }

  private worker(): ToolWorker | null {
    const idle = this.idle.pop()
    if (idle) return idle
    try {
      return startWorker()
    } catch {
      this.useWorkers = false
      return null
    }
  }
}
