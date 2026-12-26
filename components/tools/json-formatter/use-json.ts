import { useCallback, useEffect, useMemo, useState } from "react"
import { startWorker, type ToolWorker } from "@/components/tools/shared/start-worker"
import type { JsonAnswer, JsonCall } from "@/components/tools/shared/tool.worker"
import { JsonDocument, type JsonReply, type JsonRequest, type TreePage } from "@/lib/json-document"

// up to here an answer on every keystroke costs less than handing the text to a worker
const INLINE = 200_000

export type ReadRows = (at: number[], offset: number, limit: number) => Promise<TreePage>

type Unnumbered<T> = T extends unknown ? Omit<T, "id"> : never

// a json document on another thread, or here when the browser will not start one
class RemoteDocument {
  private worker: ToolWorker | null = null
  private here: JsonDocument | null = null
  private source = ""
  private next = 0
  private readonly pending = new Map<number, (result: JsonAnswer["result"]) => void>()

  open(source: string): void {
    this.source = source
    this.here = null
    try {
      this.worker ??= this.start()
      this.call({ source })
    } catch {
      this.fall()
    }
  }

  async reply(request: JsonRequest): Promise<JsonReply> {
    if (!this.here) {
      const result = await this.call({ request })
      if (result && "summary" in result) return result
    }
    return this.local().reply(request)
  }

  async rows(...range: Parameters<ReadRows>): Promise<TreePage> {
    if (!this.here) {
      const result = await this.call({ rows: range })
      if (result && "total" in result) return result
    }
    return this.local().rows(...range)
  }

  close(): void {
    this.worker?.terminate()
    this.worker = null
    this.pending.clear()
  }

  private start(): ToolWorker {
    const worker = startWorker()
    worker.onmessage = ({ data }: MessageEvent<JsonAnswer>) => {
      this.pending.get(data.id)?.(data.result)
      this.pending.delete(data.id)
    }
    worker.onerror = () => this.fall()
    return worker
  }

  private call(call: Unnumbered<JsonCall>): Promise<JsonAnswer["result"]> {
    return new Promise((resolve) => {
      if (!this.worker) return resolve(null)
      const id = this.next++
      this.pending.set(id, resolve)
      this.worker.postMessage({ json: { ...call, id } })
    })
  }

  private local(): JsonDocument {
    return (this.here ??= new JsonDocument(this.source))
  }

  // whoever is waiting gets null and works it out on this thread
  private fall(): void {
    this.local()
    const waiting = [...this.pending.values()]
    this.close()
    for (const resolve of waiting) resolve(null)
  }
}

interface Settled {
  source: string
  request: JsonRequest
  reply: JsonReply
}

export function useJson(source: string, request: JsonRequest) {
  const large = source.length > INLINE
  const inline = useMemo(() => (large ? null : new JsonDocument(source)), [large, source])
  const direct = useMemo(() => inline?.reply(request) ?? null, [inline, request])

  const [remote, setRemote] = useState<RemoteDocument | null>(null)
  const [settled, setSettled] = useState<Settled | null>(null)

  useEffect(() => {
    if (!large) return
    const document = new RemoteDocument()
    document.open(source)
    setRemote(document)
    return () => {
      document.close()
      setRemote(null)
      setSettled(null)
    }
  }, [large, source])

  useEffect(() => {
    if (!remote) return
    let current = true
    void remote.reply(request).then((reply) => {
      if (current) setSettled({ source, request, reply })
    })
    return () => {
      current = false
    }
  }, [remote, request, source])

  const rows = useCallback<ReadRows>(
    (...range) => {
      if (inline) return Promise.resolve(inline.rows(...range))
      return remote ? remote.rows(...range) : Promise.resolve({ rows: [], total: 0 })
    },
    [inline, remote]
  )

  return {
    reply: direct ?? settled?.reply ?? null,
    busy: large && settled?.request !== request,
    rows,
  }
}
