import { describe, expect, it } from "vitest"
import { fromSaved, toSaved } from "@/components/tools/dns-tools/saved"
import type { Lookup } from "@/lib/net/dns-lookup"

const reply = (records: Array<{ name: string; type: string; ttl: number; data: string }>) => ({
  status: "NOERROR",
  records,
  chain: [],
  authority: [],
  ede: [],
  signatures: [],
  authoritative: false,
  ms: 12,
})

const lookup = {
  query: { name: "example.com" },
  type: "ALL",
  server: { id: "google", label: "Google", direct: false },
  results: [
    {
      type: "MX",
      name: "example.com",
      reply: reply([{ name: "example.com", type: "MX", ttl: 300, data: "10 mx.example.com." }]),
      error: null,
    },
    { type: "CAA", name: "example.com", reply: null, error: new Error("timed out") },
  ],
  zone: "example.com",
  dnssec: null,
  reverse: null,
} as unknown as Lookup

describe("a dns answer kept in a project", () => {
  it("comes back with its question and records after a trip through storage", () => {
    const stored = JSON.parse(JSON.stringify(toSaved(lookup)))
    // a type that never answered is not the same as a type with no records
    expect(stored.result.noReplyFor).toEqual(["CAA"])
    expect(fromSaved(stored, 5)).toMatchObject({
      name: "example.com",
      type: "ALL",
      resolver: "google",
      records: [{ name: "example.com", type: "MX", ttl: "300", value: "10 mx.example.com." }],
      at: 5,
    })
  })

  it("survives data of any shape, and refuses it when there is no name", () => {
    for (const data of [{}, { input: "x" }, { input: { name: "" } }, { input: { name: {} } }]) {
      expect(fromSaved(data, 0)).toBeNull()
    }
    expect(
      fromSaved({ input: { name: "a.example" }, result: { records: [null, { type: {} }] } }, 0)
    ).toMatchObject({ records: [{ name: "", type: "", ttl: "", value: "" }], answer: "" })
  })
})
