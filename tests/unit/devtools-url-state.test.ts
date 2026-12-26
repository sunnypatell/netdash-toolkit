// @vitest-environment happy-dom
import { createElement, type ReactElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NuqsTestingAdapter, type OnUrlUpdateFunction } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"

import { Base64Encoder } from "@/components/tools/base64-encoder"
import { URLEncoder } from "@/components/tools/url-encoder"
import { JSONFormatter } from "@/components/tools/json-formatter"
import { HashGenerator } from "@/components/tools/hash-generator"
import { ColorConverter } from "@/components/tools/color-converter"
import { JWTDecoder } from "@/components/tools/jwt-decoder"
import { UserAgentParser } from "@/components/tools/user-agent-parser"
import { readRecents, rememberToolVisit } from "@/lib/tool-memory"

vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch: vi.fn() }) }))

// mode and options go in the url; base64 input, a pasted json document and a jwt stay local

function mount(node: ReactElement, searchParams = "", onUrlUpdate?: OnUrlUpdateFunction) {
  // children goes in the props object: the adapter's props type requires it, a rest arg does not
  return render(
    createElement(NuqsTestingAdapter, {
      searchParams,
      onUrlUpdate,
      children: createElement(AuthProvider, null, createElement(ProjectProvider, null, node)),
    })
  )
}

function lastSearch(onUrlUpdate: ReturnType<typeof vi.fn>) {
  return onUrlUpdate.mock.calls.at(-1)?.[0].searchParams as URLSearchParams
}

afterEach(cleanup)

const field = (label: string | RegExp) =>
  screen.getByLabelText<HTMLTextAreaElement>(label, { selector: "input, textarea" })

const answered = (text: string | RegExp) =>
  waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0))

describe("base64 encoder", () => {
  it("still decodes from a link made when the direction was a tab", async () => {
    mount(createElement(Base64Encoder), "?mode=decode&alphabet=urlsafe")
    // "😀?ÿ" in the rfc 4648 section 5 alphabet, unpadded
    await userEvent.type(field(/^Text to encode/), "8J-YgD_Dvw")
    await answered("😀?ÿ")
  })

  it("encodes what looks encoded when the link says encode", async () => {
    mount(createElement(Base64Encoder), "?mode=encode")
    await userEvent.type(field(/^Text to encode/), "SGVsbG8=")
    await answered("U0dWc2JHOD0=")
  })

  it("encodes an emoji as utf-8", async () => {
    mount(createElement(Base64Encoder))
    await userEvent.type(field(/^Text to encode/), "café 😀")
    await answered("Y2Fmw6kg8J+YgA==")
    await answered("Y2Fmw6kg8J-YgA")
  })

  it("never writes the payload to the url", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(Base64Encoder), "", onUrlUpdate)
    await userEvent.type(field(/^Text to encode/), "hunter2")
    await answered("aHVudGVyMg==")
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })
})

describe("url encoder", () => {
  it("gives a different answer per encoding for the same input", async () => {
    const cases: [string, string][] = [
      ["component", "a%20b%2Fc!"],
      ["uri", "a%20b/c!"],
      ["form", "a+b%2Fc%21"],
      ["rfc3986", "a%20b%2Fc%21"],
    ]
    for (const [enc, expected] of cases) {
      const view = mount(createElement(URLEncoder), `?mode=encode&enc=${enc}&q=a+b%2Fc!`)
      // once as the answer and once in its row
      await waitFor(() => expect(screen.getAllByText(expected).length).toBe(2))
      view.unmount()
    }
  })

  it("restores + to a space only when decoding form data", async () => {
    const answer = () => document.querySelector(".text-lg .font-mono")?.textContent
    const form = mount(createElement(URLEncoder), "?mode=decode&enc=form&q=a%2Bb")
    await waitFor(() => expect(answer()).toBe("a b"))
    form.unmount()

    mount(createElement(URLEncoder), "?mode=decode&enc=component&q=a%2Bb")
    await waitFor(() => expect(answer()).toBe("a+b"))
  })

  it("builds a url from params carried in an old link", async () => {
    mount(createElement(URLEncoder), "?mode=build&base=https%3A%2F%2Fex.com%2Fp&params=q%3Da+b")
    expect(field("URL or text").value).toBe("https://ex.com/p?q=a+b")
    expect(field("Value of q").value).toBe("a b")
  })

  it("writes an ordinary url to the page address, and one with a token nowhere", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(URLEncoder), "", onUrlUpdate)
    fireEvent.change(field("URL or text"), { target: { value: "https://ex.com/?a=1" } })
    await waitFor(() => expect(lastSearch(onUrlUpdate).get("q")).toBe("https://ex.com/?a=1"))

    fireEvent.change(field("URL or text"), { target: { value: "https://ex.com/?token=abc123" } })
    await waitFor(() => expect(lastSearch(onUrlUpdate).get("q")).toBeNull())
    expect(field("URL or text").value).toBe("https://ex.com/?token=abc123")
    for (const [update] of onUrlUpdate.mock.calls) {
      expect(String(update.searchParams)).not.toContain("abc123")
    }
  })

  it("takes a token that came in the link out of the address and the recent list", async () => {
    const link = "https://example.com/reset?token=abc123"
    const search = `?q=${encodeURIComponent(link)}`
    rememberToolVisit("url-encoder", search)
    const onUrlUpdate = vi.fn()
    mount(createElement(URLEncoder), search, onUrlUpdate)
    await waitFor(() => expect(lastSearch(onUrlUpdate).has("q")).toBe(false))
    await waitFor(() => expect(readRecents()[0].search).toBe(""))
    expect(field("URL or text").value).toBe(link)
  })
})

describe("json formatter", () => {
  const output = () => screen.getByLabelText("Output").textContent

  it("indents with a real tab when the link says tab", async () => {
    mount(createElement(JSONFormatter), "?indent=tab")
    await userEvent.type(field("JSON"), '{{"a":1}')
    // the old numeric 0 for "Tab" produced no whitespace at all
    await waitFor(() => expect(output()).toBe('{\n\t"a": 1\n}'))
  })

  it("minifies when the link says so", async () => {
    mount(createElement(JSONFormatter), "?output=minify")
    await userEvent.type(field("JSON"), '{{"a":  1}')
    await waitFor(() => expect(output()).toBe('{"a":1}'))
  })

  it("keeps a big integer and a repeated key, and warns about both", async () => {
    mount(createElement(JSONFormatter))
    await userEvent.click(screen.getByRole("button", { name: "numbers that get rounded" }))
    expect(await screen.findByText(/JavaScript reads it as 9007199254740992/)).toBeTruthy()
    expect(await screen.findByText(/"role"/, { selector: "span" })).toBeTruthy()
    expect(output()).toContain("9007199254740993")
    expect(output()!.match(/"role"/g)).toHaveLength(2)
  })

  it("keeps the pasted document out of the url", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(JSONFormatter), "", onUrlUpdate)
    await userEvent.type(field("JSON"), '{{"secret":1}')
    // typing alone must not touch the query string at all
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })
})

describe("hash generator", () => {
  it("opens on files when the link says so", () => {
    mount(createElement(HashGenerator), "?mode=file")
    expect(screen.getByLabelText("Add files")).toBeTruthy()
  })

  it("hashes as you type and names the algorithm that matches", async () => {
    mount(createElement(HashGenerator))
    await userEvent.type(field("Text"), "abc")
    // fips 180-4 vector for sha-256 of "abc"
    await answered("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")

    await userEvent.type(field("Compare with"), "a9993e364706816aba3e25717850c26c9cd0d89d")
    await answered("This text matches the checksum (SHA-1).")
  })

  it("keeps the text, the checksum and the key out of the url", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(HashGenerator), "", onUrlUpdate)
    await userEvent.type(field("Text"), "correct horse")
    await userEvent.type(field("Compare with"), "abcd")
    fireEvent.change(field("Key"), { target: { value: "battery staple" } })
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })
})

describe("color converter", () => {
  it("computes from the colour in the link with no interaction", async () => {
    mount(createElement(ColorConverter), "?c=%23ff0000")
    expect((await screen.findAllByText("rgb(255 0 0)")).length).toBeGreaterThan(0)
  })

  it("accepts a wide-gamut colour from a link", async () => {
    mount(createElement(ColorConverter), "?c=oklch(0.62%200.19%20260)")
    expect((await screen.findAllByText(/^oklch\(0\.62 0\.19 260\)$/)).length).toBeGreaterThan(0)
  })

  it("composites alpha before reporting contrast", async () => {
    // 50% black on white is about 4:1, not the 21:1 an opaque reading gives
    mount(createElement(ColorConverter), "?c=%2300000080&bg=%23ffffff")
    expect(await screen.findByText(/50% opaque/i)).toBeTruthy()
    expect(screen.queryByText("21.00:1")).toBeNull()
  })

  it("writes an edited colour back to the url", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(ColorConverter), "?c=%233b82f6", onUrlUpdate)
    const input = screen.getByLabelText(/^Color$/)
    await userEvent.clear(input)
    await userEvent.type(input, "rebeccapurple")
    await waitFor(() => expect(lastSearch(onUrlUpdate).get("c")).toBe("rebeccapurple"))
  })
})

describe("user agent parser", () => {
  it("parses the ua carried in the link", async () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
    mount(createElement(UserAgentParser), `?ua=${encodeURIComponent(ua)}`)
    expect((await screen.findAllByText(/Chrome 125/)).length).toBeGreaterThan(0)
  })

  it("does not call a real in-app browser a bot", async () => {
    const ua =
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.5.78"
    mount(createElement(UserAgentParser), `?ua=${encodeURIComponent(ua)}`)
    await screen.findAllByText(/Chrome 125/)
    expect(screen.queryByText(/^Bot|Claims to be/i)).toBeNull()
  })
})

describe("jwt decoder keeps the token out of the url", () => {
  // obviously fake: header {"alg":"none"}, payload {"sub":"fake-subject"}, empty signature
  const UNSIGNED = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJmYWtlLXN1YmplY3QiLCJuYW1lIjoiVGVzdCBVc2VyIn0."

  it("never writes the token to the query string", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(JWTDecoder), "", onUrlUpdate)
    await userEvent.type(screen.getByLabelText("Token"), UNSIGNED)
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })

  it("decodes alg none and says the token is unsigned", async () => {
    mount(createElement(JWTDecoder))
    await userEvent.type(screen.getByLabelText("Token"), UNSIGNED)
    expect(await screen.findByText(/this token is unsigned/i)).toBeTruthy()
    expect(screen.queryByText(/signature verified/i)).toBeNull()
  })

  it("never implies it checked a signature before a key is given", async () => {
    mount(createElement(JWTDecoder))
    await userEvent.type(screen.getByLabelText("Token"), UNSIGNED)
    expect(await screen.findByText("Signature not verified")).toBeTruthy()
    expect(screen.getByText(/until then a decoded token proves nothing/i)).toBeTruthy()
    expect(screen.queryByText(/signature verified/i)).toBeNull()
  })

  it("keeps the verification key out of the query string too", async () => {
    const onUrlUpdate = vi.fn()
    mount(createElement(JWTDecoder), "", onUrlUpdate)
    await userEvent.type(screen.getByLabelText("Token"), UNSIGNED)
    await userEvent.type(screen.getByLabelText("Key"), "a-shared-secret")
    expect(onUrlUpdate).not.toHaveBeenCalled()
  })
})
