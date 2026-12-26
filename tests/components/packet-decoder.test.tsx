import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { NuqsTestingAdapter, type UrlUpdateEvent } from "nuqs/adapters/testing"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PacketDecoder } from "@/components/tools/packet-decoder"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { writePcap } from "@/lib/packet/capture"
import { exampleDump, exampleFrame } from "@/lib/packet/examples"

afterEach(cleanup)

function open(search = "") {
  const onUrlUpdate = vi.fn<(event: UrlUpdateEvent) => void>()
  const view = render(
    <NuqsTestingAdapter searchParams={search} onUrlUpdate={onUrlUpdate}>
      <AuthProvider>
        <ProjectProvider>
          <PacketDecoder />
        </ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
  return { ...view, onUrlUpdate }
}

const capture = (name: string, ...ids: Array<Parameters<typeof exampleFrame>[0]>) =>
  new File(
    [
      writePcap(
        ids.map((id) => ({ bytes: exampleFrame(id) })),
        "ethernet"
      ),
    ],
    name
  )

const field = (name: RegExp) => screen.getByRole("treeitem", { name })
const selectedBytes = () =>
  within(screen.getByRole("grid", { name: "Packet bytes" }))
    .getAllByRole("gridcell", { selected: true })
    .map((cell) => Number(cell.dataset.at))

describe("fields and bytes point at each other", () => {
  it("a field lights up its bytes", () => {
    open()
    fireEvent.click(field(/^Destination port/))
    expect(selectedBytes()).toEqual([36, 37])
    expect(screen.getByText(/Bytes 36 to 37/)).toBeTruthy()
  })

  it("a byte finds its field, and a second press finds the one sharing it", () => {
    open()
    const cell = screen.getAllByRole("gridcell")[14]
    fireEvent.click(cell)
    expect(field(/^Version/).getAttribute("aria-selected")).toBe("true")
    fireEvent.click(cell)
    expect(field(/^Header length\s*20 bytes/).getAttribute("aria-selected")).toBe("true")
  })

  it("a byte inside a folded group unfolds it", () => {
    open()
    const last = screen.getAllByRole("gridcell").at(-1)!
    expect(screen.queryByRole("treeitem", { name: /^Factor/ })).toBeNull()
    fireEvent.click(last)
    const picked = screen.getByRole("treeitem", { selected: true })
    expect(Number(picked.getAttribute("aria-level"))).toBeGreaterThan(2)
  })

  it("works from the keyboard alone", async () => {
    open()
    const first = field(/^Ethernet/)
    first.focus()
    fireEvent.keyDown(first, { key: "ArrowDown" })
    expect(document.activeElement).toBe(field(/^Destination\s*00:1b/))
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: "ArrowLeft" })
    expect(first.getAttribute("aria-expanded")).toBe("false")

    const cells = screen.getAllByRole("gridcell")
    cells[0].focus()
    fireEvent.keyDown(cells[0], { key: "ArrowRight" })
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.at).toBe("1"))
    fireEvent.keyDown(document.activeElement!, { key: "End", ctrlKey: true })
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.at).toBe("73"))
  })

  it("keeps one tab stop in the tree and one in the grid", () => {
    open()
    const stops = (role: string) =>
      screen.getAllByRole(role).filter((item) => item.getAttribute("tabindex") === "0")
    expect(stops("treeitem")).toHaveLength(1)
    expect(stops("gridcell")).toHaveLength(1)
  })
})

describe("input", () => {
  const box = () => screen.getByRole("textbox", { name: "Packet bytes" })

  it("answers a paste, and keeps it out of the url", async () => {
    const { onUrlUpdate } = open()
    fireEvent.change(box(), { target: { value: exampleDump("arp") } })
    expect(await screen.findAllByText(/asks who has 10\.0\.0\.1/)).not.toHaveLength(0)
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })

  it("says what is wrong with text that is not a dump", async () => {
    open()
    fireEvent.change(box(), { target: { value: "45 00 0g" } })
    expect(await screen.findByText(/Line 1 has "0g"/)).toBeTruthy()
    expect(screen.queryByRole("tree")).toBeNull()
  })

  it("lists several packets and decodes the one picked", async () => {
    open("?example=several")
    const list = screen.getByRole("grid", { name: "Packets" })
    const rows = within(list).getAllByRole("row")
    expect(rows).toHaveLength(6)
    fireEvent.click(rows[2])
    expect(await screen.findAllByText(/^ARP request: 10\.0\.0\.5 asks/)).not.toHaveLength(0)
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), {
      target: { value: "client hello" },
    })
    await waitFor(() => expect(within(list).getAllByRole("row")).toHaveLength(2))
  })

  it("opens a capture file and closes it again", async () => {
    const { container } = open()
    const file = capture("office.pcap", "arp", "dns")
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [file] } })
    expect(await screen.findByText("office.pcap")).toBeTruthy()
    expect(screen.getByText(/2 packets/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Close file" }))
    expect(box()).toBeTruthy()
  })

  it("survives a paste that shrinks under an active filter", async () => {
    open("?example=several")
    fireEvent.change(screen.getByRole("searchbox", { name: "Filter" }), {
      target: { value: "client hello" },
    })
    const list = () => within(screen.getByRole("grid", { name: "Packets" }))
    await waitFor(() => expect(list().getAllByRole("row")).toHaveLength(2))
    fireEvent.change(box(), { target: { value: `${exampleDump("arp")}\n\n${exampleDump("tls")}` } })
    await waitFor(() => expect(list().getAllByRole("row")[1].textContent).toMatch(/^2/))
  })

  it("leaves focus in the box when an edit moves the selection", async () => {
    open("?example=several")
    const rows = within(screen.getByRole("grid", { name: "Packets" })).getAllByRole("row")
    fireEvent.click(rows[3])
    fireEvent.keyDown(rows[3], { key: "Enter" })
    box().focus()
    fireEvent.change(box(), { target: { value: `${exampleDump("arp")}\n\n${exampleDump("tls")}` } })
    expect(await screen.findAllByText(/^ARP request: 10\.0\.0\.5 asks/)).not.toHaveLength(0)
    expect(document.activeElement).toBe(box())
  })

  it("does not call packets clean that it never decoded", async () => {
    const { container } = open()
    const bytes = writePcap([{ bytes: exampleFrame("arp") }, { bytes: exampleFrame("dns") }], "ip")
    new DataView(bytes.buffer).setUint32(20, 105, true)
    fireEvent.change(container.querySelector("input[type=file]")!, {
      target: { files: [new File([bytes], "wifi.pcap")] },
    })
    fireEvent.click(await screen.findByRole("button", { name: "Only broken" }))
    expect(await screen.findByText(/^Nothing was checked/)).toBeTruthy()
  })

  it("keeps the last file picked when an earlier one is slower to load", async () => {
    const { container } = open()
    const picker = container.querySelector("input[type=file]")!
    const slow = capture("slow.pcap", "arp", "dns")
    const content = await slow.arrayBuffer()
    let finish = () => {}
    slow.arrayBuffer = () => new Promise((resolve) => (finish = () => resolve(content)))
    fireEvent.change(picker, { target: { files: [slow] } })
    fireEvent.change(picker, { target: { files: [capture("fast.pcap", "syn", "tls")] } })
    expect(await screen.findByText("fast.pcap")).toBeTruthy()
    finish()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByText("slow.pcap")).toBeNull()
  })

  it("reads a dump that powershell saved as utf-16", async () => {
    const { container } = open()
    const file = new File([Buffer.from(`\ufeff${exampleDump("arp")}`, "utf16le")], "dump.txt")
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [file] } })
    expect(await screen.findAllByText(/asks who has 10\.0\.0\.1/)).not.toHaveLength(0)
  })

  it("announces a file it cannot read, on the button that opened it", async () => {
    const { container } = open()
    const picker = container.querySelector("input[type=file]")!
    const opener = screen.getByRole("button", { name: "Open a capture" })
    const photo = new File([Uint8Array.from([1, 2, 3, 0, 255])], "photo.png")
    // the region has to be there before its text, or a screen reader says nothing
    const regions = screen.getAllByRole("status", { hidden: true })

    fireEvent.change(picker, { target: { files: [photo] } })
    const message = await screen.findByText(/not a pcap or pcapng file/)
    expect(regions).toContain(message)
    expect(opener.getAttribute("aria-describedby")).toBe(message.id)
    // the packet in the box is still a good one
    expect(box().getAttribute("aria-invalid")).toBeNull()

    fireEvent.change(picker, { target: { files: [capture("office.pcap", "arp", "dns")] } })
    expect(await screen.findByText("office.pcap")).toBeTruthy()
    expect(opener.getAttribute("aria-describedby")).toBeNull()
    fireEvent.change(picker, { target: { files: [photo] } })
    expect((await screen.findByText(/not a pcap or pcapng file/)).id).toBe(message.id)
    expect(screen.getByText("office.pcap")).toBeTruthy()
  })
})
