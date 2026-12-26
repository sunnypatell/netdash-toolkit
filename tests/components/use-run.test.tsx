import { StrictMode } from "react"
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { forgetRuns, runKey, useRun, type Keep, type RunContext } from "@/components/net/use-run"

type Ask = [name: string]
type Action = (context: RunContext<string>, name: string) => Promise<string>

const answer = vi.fn<Action>(async (_, name) => `${name} answered`)

const page = (input: string | null, over: Partial<Keep<Ask, string>> = {}) =>
  renderHook(
    ({ input }: { input: string | null }) =>
      useRun<Ask, string>(answer, { name: "tool/main", input: input ? [input] : null, ...over }),
    { initialProps: { input } }
  )

async function finish(input: string, over?: Partial<Keep<Ask, string>>) {
  const { result, unmount } = page(input, over)
  await act(async () => result.current.run(input))
  const last = result.current
  unmount()
  return last
}

beforeEach(() => {
  answer.mockReset()
  answer.mockImplementation(async (_, name) => `${name} answered`)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("an answer that outlives its page", () => {
  it("is there from the first render, with the time it was given and nothing sent", async () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ["Date"] })
    await finish("a.example")
    vi.setSystemTime(1_800_000)

    const seen: (string | null)[] = []
    const { result } = renderHook(() => {
      const run = useRun<Ask, string>(answer, { name: "tool/main", input: ["a.example"] })
      seen.push(run.data)
      return run
    })
    expect(new Set(seen)).toEqual(new Set(["a.example answered"]))
    expect(result.current).toMatchObject({ at: 1_000_000, busy: false, asked: ["a.example"] })
    expect(answer).toHaveBeenCalledTimes(1)
  })

  it("lasts from when it was left, however long somebody read it, and not for long", async () => {
    const minutes = (count: number) => vi.setSystemTime(count * 60_000)
    vi.useFakeTimers({ now: 0, toFake: ["Date"] })
    const { result, unmount } = page("a.example")
    await act(async () => result.current.run("a.example"))
    minutes(60)
    unmount()
    minutes(70)
    const back = page("a.example")
    expect(back.result.current.data).toBe("a.example answered")
    back.unmount()
    minutes(90)
    expect(page("a.example").result.current.data).toBeNull()
  })

  it("never shows under another input, another run or a run that keeps nothing", async () => {
    await finish("a.example")
    expect(page("b.example").result.current.data).toBeNull()
    expect(page(null).result.current.data).toBeNull()
    expect(page("a.example", { name: "tool/other" }).result.current.data).toBeNull()
    expect(renderHook(() => useRun<Ask, string>(answer)).result.current.data).toBeNull()
  })

  it("does not turn up while somebody types their way past an earlier input", async () => {
    await finish("a.example")
    const { result, rerender } = page("a.exampl")
    rerender({ input: "a.example" })
    expect(result.current.data).toBeNull()
  })

  it("is only kept when it is finished and says something", async () => {
    await finish("empty.example", { worth: () => false })
    expect(page("empty.example").result.current.data).toBeNull()

    answer.mockImplementation(async ({ update }, name) => {
      update("half")
      return name === "stopped.example" ? new Promise(() => {}) : Promise.reject(new Error("no"))
    })
    const stopped = page("stopped.example")
    act(() => stopped.result.current.run("stopped.example"))
    act(() => stopped.result.current.stop())
    expect(stopped.result.current.data).toBe("half")
    stopped.unmount()
    expect(page("stopped.example").result.current.data).toBeNull()

    expect((await finish("failed.example")).data).toBe("half")
    expect(page("failed.example").result.current.data).toBeNull()
  })

  it("gives way to a later failure, but not to a run that was cut short", async () => {
    await finish("a.example")
    answer.mockImplementation(() => new Promise(() => {}))
    const left = page("a.example")
    act(() => left.result.current.run("a.example"))
    left.unmount()
    expect(page("a.example").result.current.data).toBe("a.example answered")

    answer.mockImplementation(() => Promise.reject(new Error("no")))
    await finish("a.example")
    expect(page("a.example").result.current.data).toBeNull()
  })

  it("is not kept when the input is marked as private", async () => {
    const by = (name: string) => (name.includes("token") ? null : name)
    await finish("a.example/?token=1", { by })
    expect(page("a.example/?token=1", { by }).result.current.data).toBeNull()
    // nor under any other key
    expect(page("a.example/?token=1").result.current.data).toBeNull()
  })

  it("is forgotten by reset, and by the reset of its own tool only", async () => {
    await finish("a.example")
    const { result, unmount } = page("a.example")
    act(() => result.current.reset())
    expect(result.current.data).toBeNull()
    unmount()
    expect(page("a.example").result.current.data).toBeNull()

    await finish("a.example")
    await finish("a.example", { name: "tool-two/main" })
    forgetRuns("tool/")
    expect(page("a.example").result.current.data).toBeNull()
    expect(page("a.example", { name: "tool-two/main" }).result.current.data).not.toBeNull()
    forgetRuns(runKey("tool-two/main", ["a.example"]))
    expect(page("a.example", { name: "tool-two/main" }).result.current.data).toBeNull()
  })

  it("makes room by dropping the oldest", async () => {
    for (let n = 0; n <= 20; n++) await finish(`${n}.example`)
    expect(page("0.example").result.current.data).toBeNull()
    expect(page("1.example").result.current.data).toBe("1.example answered")
    expect(page("20.example").result.current.data).toBe("20.example answered")
  })
})

describe("open", () => {
  const mount = (input: string) =>
    renderHook(() => useRun<Ask, string>(answer, { name: "tool/main", input: [input] }), {
      wrapper: StrictMode,
    })

  it("asks only when nothing is kept, and once however often it is called", async () => {
    const { result, unmount } = mount("a.example")
    await act(async () => result.current.open("a.example"))
    act(() => result.current.open("a.example"))
    expect(answer).toHaveBeenCalledTimes(1)
    unmount()

    const back = mount("a.example")
    act(() => back.result.current.open("a.example"))
    expect(back.result.current.data).toBe("a.example answered")
    expect(answer).toHaveBeenCalledTimes(1)
    // run is the button, which always asks
    await act(async () => back.result.current.run("a.example"))
    expect(answer).toHaveBeenCalledTimes(2)
  })
})

describe("moving through the history without leaving the page", () => {
  const goTo = (key: string) => vi.stubGlobal("navigation", { currentEntry: { key } })

  it("shows what belongs to the entry it lands on, or nothing", async () => {
    goTo("first")
    const { result, rerender } = page("a.example")
    await act(async () => result.current.run("a.example"))
    // typing stays in its entry, and the answer says itself what it is about
    rerender({ input: "a.example.or" })
    expect(result.current.data).toBe("a.example answered")

    goTo("second")
    rerender({ input: "b.example" })
    expect(result.current.data).toBeNull()
    await act(async () => result.current.run("b.example"))
    expect(result.current.data).toBe("b.example answered")

    goTo("first")
    rerender({ input: "a.example" })
    expect(result.current).toMatchObject({ data: "a.example answered", busy: false })
    expect(answer).toHaveBeenCalledTimes(2)
  })

  it("leaves the answer alone when a link only jumps within the page", async () => {
    goTo("first")
    const { result, rerender } = page("a.example")
    await act(async () => result.current.run("a.example"))
    rerender({ input: "a.example.or" })
    goTo("jumped")
    act(() => {
      const [oldURL, newURL] = ["https://a.example/?q=1", "https://a.example/?q=1#there"]
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL }))
    })
    rerender({ input: "a.example.or" })
    expect(result.current.data).toBe("a.example answered")
    // and typing goes on in the entry the jump made
    rerender({ input: "a.example.org" })
    expect(result.current.data).toBe("a.example answered")
  })

  it("drops a run that was still going for the entry it left", async () => {
    goTo("first")
    let settle = (_: string) => {}
    answer.mockImplementation(() => new Promise((resolve) => (settle = resolve)))
    const { result, rerender } = page("a.example")
    act(() => result.current.run("a.example"))
    goTo("second")
    rerender({ input: "b.example" })
    expect(result.current.busy).toBe(false)
    await act(async () => settle("late"))
    expect(result.current.data).toBeNull()
  })
})
