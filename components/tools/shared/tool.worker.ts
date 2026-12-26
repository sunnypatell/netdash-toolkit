import { hashBlob, type HashName } from "@/lib/hash"
import { JsonDocument, type JsonReply, type JsonRequest, type TreePage } from "@/lib/json-document"

export interface HashRequest {
  file: Blob
  name: HashName
  key: Uint8Array | null
}

export type HashReply = { bytes: number } | { hex: string } | { failed: true }

export type JsonCall =
  | { id: number; source: string }
  | { id: number; request: JsonRequest }
  | { id: number; rows: [at: number[], offset: number, limit: number] }

export interface JsonAnswer {
  id: number
  result: JsonReply | TreePage | null
}

export type ToolCall = { hash: HashRequest } | { json: JsonCall }

let document = new JsonDocument("")

const reply = (message: HashReply | JsonAnswer) => self.postMessage(message)

self.onmessage = ({ data }: MessageEvent<ToolCall>) => {
  if ("hash" in data) void hash(data.hash)
  else reply({ id: data.json.id, result: read(data.json) })
}

async function hash({ file, name, key }: HashRequest) {
  try {
    reply({ hex: await hashBlob(file, name, { key, onProgress: (bytes) => reply({ bytes }) }) })
  } catch {
    reply({ failed: true })
  }
}

function read(call: JsonCall): JsonAnswer["result"] {
  if ("request" in call) return document.reply(call.request)
  if ("rows" in call) return document.rows(...call.rows)
  document = new JsonDocument(call.source)
  return null
}
