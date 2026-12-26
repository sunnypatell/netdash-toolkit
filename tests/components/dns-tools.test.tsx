import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { ToolShell } from "@/components/tool-shell"
import { DNSTools } from "@/components/tools/dns-tools"
import { fromSaved } from "@/components/tools/dns-tools/saved"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { clearCache } from "@/lib/net/cache"
import { typeName } from "@/lib/net/dns-wire"

// the page end to end: a link in, one resolver's wire answers, words and dig lines out

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]
const name = (text: string) => [
  ...text
    .split(".")
    .filter(Boolean)
    .flatMap((label) => [label.length, ...Array.from(label, (c) => c.charCodeAt(0))]),
  0,
]
const text = (value: string) => [value.length, ...Array.from(value, (c) => c.charCodeAt(0))]

interface Entry {
  owner?: string
  type: number
  rdata: number[]
}

function message(owner: string, type: number, answers: Entry[], rcode = 0) {
  return new Uint8Array([
    ...[...u16(0), 0x81, 0x80 | rcode, ...u16(1), ...u16(answers.length), ...u16(0), ...u16(0)],
    ...[...name(owner), ...u16(type), ...u16(1)],
    ...answers.flatMap((entry) => [
      ...name(entry.owner ?? owner),
      ...[...u16(entry.type), ...u16(1), 0, 0, ...u16(300)],
      ...[...u16(entry.rdata.length), ...entry.rdata],
    ]),
  ])
}

function readQuestion(url: string) {
  const { host, searchParams } = new URL(url)
  const raw = atob(searchParams.get("dns")!.replace(/-/g, "+").replace(/_/g, "/"))
  const labels: string[] = []
  let at = 12
  while (raw.charCodeAt(at) > 0) {
    const length = raw.charCodeAt(at)
    labels.push(raw.slice(at + 1, at + 1 + length))
    at += length + 1
  }
  return {
    host,
    name: labels.join("."),
    type: typeName((raw.charCodeAt(at + 1) << 8) | raw.charCodeAt(at + 2)),
  }
}

type Question = ReturnType<typeof readQuestion>

function answerWith(records: (question: Question) => Entry[]) {
  const asked: Question[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const question = readQuestion(String(url))
    asked.push(question)
    return new Response(message(question.name, 1, records(question)))
  })
  return asked
}

function mount(searchParams: string, onUrlUpdate?: OnUrlUpdateFunction) {
  return render(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate}>
      <AuthProvider>
        <ProjectProvider>
          <ToolShell slug="dns-tools">
            <DNSTools />
          </ToolShell>
        </ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

const lookUp = () => fireEvent.click(screen.getByRole("button", { name: "Look up" }))

beforeEach(() => {
  clearCache()
  // the clipboard api only exists in a secure context
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("dns tools", () => {
  it("looks an https record up from a link and lays its parameters out", async () => {
    // rfc 9460: priority 1, target ".", alpn h3 and h2, one ipv4 hint
    const rdata = [
      ...[...u16(1), 0],
      ...[...u16(1), ...u16(6), ...text("h3"), ...text("h2")],
      ...[...u16(4), ...u16(4), 192, 0, 2, 1],
    ]
    const asked = answerWith(({ type }) => (type === "HTTPS" ? [{ type: 65, rdata }] : []))
    mount("?name=example.com&type=HTTPS&provider=cloudflare")
    lookUp()

    expect(await screen.findByText("ALPN protocols")).toBeTruthy()
    expect(screen.getByText("h3,h2")).toBeTruthy()
    expect(screen.getByText(/ServiceMode/)).toBeTruthy()
    // nothing goes to a resolver the visitor did not pick
    expect(new Set(asked.map((question) => question.host))).toEqual(new Set(["cloudflare-dns.com"]))
  })

  it("asks for every common type by default and sums them up in a sentence", async () => {
    const asked = answerWith(({ name: owner, type }) =>
      owner !== "example.com"
        ? []
        : type === "A"
          ? [{ type: 1, rdata: [192, 0, 2, 1] }]
          : type === "MX"
            ? [{ type: 15, rdata: [...u16(1), ...name("aspmx.l.google.com")] }]
            : []
    )
    mount("?name=example.com")
    lookUp()
    expect(
      await screen.findByText(/points to 192\.0\.2\.1\. Mail goes to Google Workspace\./)
    ).toBeTruthy()
    const types = asked.filter((q) => q.name === "example.com").map((q) => q.type)
    for (const type of ["A", "AAAA", "MX", "NS", "TXT", "CAA", "HTTPS", "SOA"]) {
      expect(types).toContain(type)
    }
    expect(asked.some((q) => q.name === "_dmarc.example.com" && q.type === "TXT")).toBe(true)
  })

  it("copies the whole answer as dig lines", async () => {
    answerWith(({ type }) =>
      type === "CAA"
        ? [
            { owner: "www.example.com", type: 5, rdata: name("example.com") },
            {
              owner: "example.com",
              type: 257,
              rdata: [0, ...text("issue"), ...Array.from("ca.example.com", (c) => c.charCodeAt(0))],
            },
          ]
        : []
    )
    const writeText = vi.mocked(navigator.clipboard.writeText)
    writeText.mockClear()
    mount("?name=www.example.com&type=CAA")
    lookUp()

    fireEvent.click(await screen.findByRole("button", { name: "Copy all 2 records as dig lines" }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(writeText.mock.calls.at(-1)?.[0]).toBe(
      [
        "www.example.com.\t300\tIN\tCNAME\texample.com.",
        'example.com.\t300\tIN\tCAA\t0 issue "ca.example.com"',
      ].join("\n")
    )
    // every per-record copy is named for what it copies
    expect(screen.getByRole("button", { name: /^Copy CAA record 0 issue/ })).toBeTruthy()
  })

  it("asks cloudflare when an old link names a resolver that refuses web pages, and says so", async () => {
    const asked = answerWith(() => [])
    mount("?name=example.com&type=A&provider=quad9")
    expect(screen.getByText(/Quad9 does not answer web pages/)).toBeTruthy()
    lookUp()
    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    expect(asked[0].host).toBe("cloudflare-dns.com")
  })

  it("shows a finished answer again on the way back, sends nothing for it, and forgets it on reset", async () => {
    const asked = answerWith(({ type }) =>
      type === "A" ? [{ type: 1, rdata: [192, 0, 2, 1] }] : []
    )
    const sentence = /points to 192\.0\.2\.1/
    mount("?name=example.com")
    lookUp()
    await screen.findByText(sentence)
    await screen.findByRole("button", { name: /^Compare/ })
    cleanup()
    // without this the resolver's own cache could hide a second round of questions
    clearCache()
    const sent = asked.length

    mount("?name=example.net")
    expect(screen.queryByText(sentence)).toBeNull()
    cleanup()
    mount("?name=example.com&type=MX")
    expect(screen.queryByText(sentence)).toBeNull()
    cleanup()

    mount("?name=example.com")
    expect(screen.getByText(sentence)).toBeTruthy()
    expect(screen.queryByText(/in one go/)).toBeNull()
    expect(asked.length).toBe(sent)

    fireEvent.click(screen.getByRole("button", { name: "Reset" }))
    expect(screen.queryByText(sentence)).toBeNull()
    cleanup()
    mount("?name=example.com")
    expect(screen.queryByText(sentence)).toBeNull()
    expect(asked.length).toBe(sent)
  })

  it("explains a bad input at the field and sends nothing", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
    mount("?name=192.0.2.0/24")
    lookUp()
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toMatch(/one IP address/)
    expect(
      screen.getByLabelText("Domain name or IP address").getAttribute("aria-describedby")
    ).toContain(alert.id)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("says it could not reach the resolver instead of showing no records", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))
    mount("?name=example.com")
    lookUp()
    expect(await screen.findByText("Could not reach Cloudflare DNS")).toBeTruthy()
    expect(screen.queryByText(/has no/)).toBeNull()
  })

  it("reads a saved lookup back, and refuses one it cannot read", () => {
    const at = Date.UTC(2026, 11, 24)
    const row = { name: "example.com", type: "A", ttl: 300, value: "192.0.2.1" }
    const saved = fromSaved(
      { input: { name: "example.com", type: "A", resolver: "google" }, result: { records: [row] } },
      at
    )
    expect(saved).toMatchObject({ name: "example.com", resolver: "google", at })
    expect(saved?.records).toEqual([{ ...row, ttl: "300" }])
    expect(fromSaved({ input: { type: "A" } }, at)).toBeNull()
  })

  it("keeps the url to name, type and provider", async () => {
    const onUrlUpdate = vi.fn()
    mount("?name=example.com&type=MX", onUrlUpdate)
    fireEvent.change(screen.getByLabelText("Domain name or IP address"), {
      target: { value: "example.net" },
    })
    await waitFor(() => expect(onUrlUpdate).toHaveBeenCalled())
    const params = onUrlUpdate.mock.calls.at(-1)?.[0].searchParams as URLSearchParams
    expect([...params.keys()].sort()).toEqual(["name", "type"])
    expect(params.get("name")).toBe("example.net")
  })

  it("falls back to every common type when a link names one it does not offer", () => {
    mount("?name=example.com&type=AXFR")
    expect(screen.getByRole("combobox", { name: "Record type" }).textContent).toBe("All common")
  })
})
