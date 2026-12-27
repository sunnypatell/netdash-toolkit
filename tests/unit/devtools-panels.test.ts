// @vitest-environment happy-dom
import { createElement, type ComponentType } from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import axe from "axe-core"

import { Base64Encoder } from "@/components/tools/base64-encoder"
import { HashGenerator } from "@/components/tools/hash-generator"
import { JSONFormatter } from "@/components/tools/json-formatter"
import { JWTDecoder } from "@/components/tools/jwt-decoder"
import { PasswordGenerator } from "@/components/tools/password-generator"
import { URLEncoder } from "@/components/tools/url-encoder"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// the shared gates see these pages empty; this file sees them with something in them

const AXE_OPTIONS: axe.RunOptions = {
  runOnly: {
    type: "tag",
    values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
  },
  // happy-dom never paints, so contrast is asserted from tokens elsewhere
  rules: { "color-contrast": { enabled: false } },
}

const mount = (Tool: ComponentType, searchParams = "") =>
  render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      hasMemory: true,
      children: createElement(AuthProvider, {
        children: createElement(ProjectProvider, { children: createElement(Tool) }),
      }),
    })
  )

const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: "input, textarea" }), {
    target: { value },
  })

const valueOf = (label: string | RegExp) =>
  screen.getByLabelText<HTMLTextAreaElement>(label, { selector: "input, textarea" }).value

function addFiles(container: HTMLElement, files: File[]) {
  const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!
  fireEvent.change(picker, { target: { files } })
}

afterEach(cleanup)

const LINK =
  "https://ex.com/p?q=red%20shoes&utm_source=mail&next=https%3A%2F%2Fgo.example%2F&x=a%252Fb"

describe("no accessibility violations once there is a result", () => {
  it.each<[string, ComponentType, () => void, RegExp]>([
    [
      "hash",
      HashGenerator,
      () => {
        fill("Text", "abc")
        fill("Compare with", "900150983cd24fb0d6963f7d28e17f72")
      },
      /This text matches the checksum \(MD5\)\./,
    ],
    ["password", PasswordGenerator, () => {}, /Strong/],
    ["base64 encode", Base64Encoder, () => fill(/^Text to encode/, "café"), /encoded\./],
    [
      "base64 decode",
      Base64Encoder,
      () => fill(/^Text to encode/, "SGVsbG8sIFdvcmxkIQ=="),
      /^Hello, World!$/,
    ],
    ["url", URLEncoder, () => fill("URL or text", LINK), /4 parameters, 1 of them tracking/],
    ["json", JSONFormatter, () => fill("JSON", '{"a":[1,2]}'), /An object with 1 key/],
    ["json with a mistake", JSONFormatter, () => fill("JSON", "{a: 1}"), /What it would change/],
    [
      "jwt",
      JWTDecoder,
      () => fireEvent.click(screen.getByRole("button", { name: "an expired token" })),
      /^Expired .* ago\.$/,
    ],
  ])("%s", async (_name, Tool, act, settled) => {
    const { container } = mount(Tool)
    act()
    expect((await screen.findAllByText(settled)).length).toBeGreaterThan(0)
    const { violations } = await axe.run(container, AXE_OPTIONS)
    expect(violations.map(({ id, help }) => ({ id, help }))).toEqual([])
  })
})

describe("making a password", () => {
  it("keeps the export advice to two short sentences, and only where it matters", () => {
    const note = (search: string) => {
      const { unmount } = mount(PasswordGenerator, search)
      const text = screen.getByText(/random number source/).textContent!
      unmount()
      return text.split("before you leave.")[1]
    }
    expect(note("")).toBe(
      " Exported files hold each password exactly as shown. In a spreadsheet, set the column to text first."
    )
    expect(note("?kind=pin")).toMatch(/hold each PIN exactly as shown/)
    expect(note("?kind=passphrase")).toBe("")
  })
})

describe("hashing files", () => {
  it("checks each file against the list dropped with it", async () => {
    const { container } = mount(HashGenerator)
    addFiles(container, [
      new File(["abc"], "good.bin"),
      new File(["abd"], "bad.bin"),
      new File(
        [
          "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  good.bin\n",
          "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  bad.bin\n",
          "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  gone.bin\n",
        ],
        "SHA256SUMS"
      ),
    ])
    expect(await screen.findByText("Matches (SHA-256)")).toBeTruthy()
    expect(await screen.findByText("Does not match (SHA-256)")).toBeTruthy()
    expect((await screen.findAllByText(/^bad\.bin does not match the checksum/)).length).toBe(1)
    expect(screen.getByText(/1 file in the list was not added: gone\.bin/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Remove bad.bin" }))
    expect((await screen.findAllByText("good.bin matches the checksum.")).length).toBeGreaterThan(0)
  })

  it("does not vouch for a file the list leaves out", async () => {
    const { container } = mount(HashGenerator)
    addFiles(container, [
      new File(["abc"], "good.bin"),
      new File(["abd"], "extra.bin"),
      new File(
        ["ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
        "good.bin.sha256"
      ),
    ])
    const verdict = "good.bin matches the checksum. The other file is not in the checksum list."
    expect((await screen.findAllByText(verdict)).length).toBeGreaterThan(0)
  })

  it("finds the text whose line ending was lost", async () => {
    mount(HashGenerator)
    fill("Text", "hello")
    fill("Compare with", "5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03")
    expect(
      (await screen.findAllByText(/with a newline at the end, which is what echo adds/)).length
    ).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole("button", { name: "Use that text" }))
    expect((await screen.findAllByText(/^This text matches the checksum/)).length).toBeGreaterThan(
      0
    )
  })
})

describe("editing a url", () => {
  it("rewrites the text, and only the part that was edited", () => {
    mount(URLEncoder)
    fill("URL or text", LINK)
    fill("Value of q", "a&b")
    expect(valueOf("URL or text")).toBe(LINK.replace("red%20shoes", "a%26b"))
    fireEvent.click(screen.getByRole("button", { name: "Encode it once" }))
    expect(valueOf("Value of x")).toBe("a/b")
    fireEvent.click(screen.getByRole("button", { name: "Remove tracking" }))
    expect(valueOf("URL or text")).not.toContain("utm_source")
    fireEvent.click(screen.getByRole("button", { name: "Put it back" }))
    expect(valueOf("URL or text")).toContain("utm_source=mail")
  })

  it("keeps focus on the list when a parameter removes its own row", () => {
    mount(URLEncoder)
    fill("URL or text", LINK)
    const remove = screen.getByRole("button", { name: "Remove q" })
    remove.focus()
    fireEvent.click(remove)
    expect(document.activeElement?.tagName).toBe("UL")
  })
})

describe("reading json", () => {
  it("repairs on request, says what changed, and can go back", async () => {
    mount(JSONFormatter)
    fill("JSON", "{name: 'web', ports: [80,]}")
    fireEvent.click(await screen.findByRole("button", { name: "Repair it" }))
    expect(await screen.findByText("What changed")).toBeTruthy()
    expect(JSON.parse(valueOf("JSON"))).toEqual({ name: "web", ports: [80] })
    fireEvent.click(screen.getByRole("button", { name: "Undo the change" }))
    expect(valueOf("JSON")).toBe("{name: 'web', ports: [80,]}")
  })

  it("opens the tree one level at a time", async () => {
    mount(JSONFormatter, "?output=tree")
    fill("JSON", '{"hosts":[{"ip":"192.0.2.1"}]}')
    fireEvent.click(await screen.findByRole("button", { name: /hosts\s+list, 1/ }))
    fireEvent.click(await screen.findByRole("button", { name: /0\s+object, 1/ }))
    expect(await screen.findByText(/"192\.0\.2\.1"/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Copy path $.hosts[0].ip" })).toBeTruthy()
  })
})

describe("decoding base64", () => {
  it("names the character that does not belong and selects it", async () => {
    mount(Base64Encoder, "?as=base64")
    fill(/^Text to encode/, "SGVs\nbG*8s")
    const field = screen.getByLabelText<HTMLTextAreaElement>(/^Text to encode/)
    await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"))
    expect(screen.getByText(/It is at line 2, character 3/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Show the character" }))
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe("*")
  })

  it("shows a picture from a data url", async () => {
    const { container } = mount(Base64Encoder)
    fireEvent.click(screen.getByRole("button", { name: "Image" }))
    const picture = await within(container).findByAltText("The decoded picture")
    expect(picture.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/)
  })
})
