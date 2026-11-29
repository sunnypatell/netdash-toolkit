import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useAsyncAction } from "@/components/tools/shared/use-async-action"

// the one guard every networked form submits through: one call at a time, and only a live call lands

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// what fetch does with an aborted signal, so an abort surfaces the way it would on the wire
function abortable<T>(signal: AbortSignal, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    promise.then(resolve, reject)
  })
}

afterEach(() => vi.restoreAllMocks())

describe("useAsyncAction", () => {
  it("drops a run made while one is in flight, then frees the guard when it settles", async () => {
    const call = deferred<string>()
    const action = vi.fn(
      async (_signal: AbortSignal, host: string) => `${host}:${await call.promise}`
    )
    const onSuccess = vi.fn()
    const { result } = renderHook(() => useAsyncAction(action, { onSuccess }))

    let first!: Promise<void>
    await act(async () => {
      // same tick: the busy state has not re-rendered yet, so only the ref can stop this
      first = result.current.run("example.com")
      void result.current.run("example.com")
    })
    expect(action).toHaveBeenCalledTimes(1)
    expect(result.current.busy).toBe(true)

    await act(async () => {
      await result.current.run("example.org")
    })
    expect(action).toHaveBeenCalledTimes(1)

    await act(async () => {
      call.resolve("ok")
      await first
    })
    expect(onSuccess).toHaveBeenCalledExactlyOnceWith("example.com:ok")
    expect(result.current.busy).toBe(false)

    await act(async () => {
      await result.current.run("example.net")
    })
    expect(action).toHaveBeenCalledTimes(2)
  })

  it("applies only the latest call when an older one settles after it", async () => {
    const older = deferred<string>()
    const newer = deferred<string>()
    const replies = [older, newer]
    const signals: AbortSignal[] = []
    const onSuccess = vi.fn()
    const { result } = renderHook(() =>
      useAsyncAction(
        (signal: AbortSignal) => {
          signals.push(signal)
          return replies[signals.length - 1].promise
        },
        { onSuccess }
      )
    )

    let first!: Promise<void>
    let second!: Promise<void>
    await act(async () => {
      first = result.current.run()
    })
    act(() => result.current.cancel())
    expect(result.current.busy).toBe(false)
    expect(signals[0].aborted).toBe(true)

    await act(async () => {
      second = result.current.run()
    })
    expect(result.current.busy).toBe(true)

    await act(async () => {
      newer.resolve("newer")
      await second
    })
    await act(async () => {
      older.resolve("older")
      await first
    })

    expect(onSuccess).toHaveBeenCalledExactlyOnceWith("newer")
    expect(signals[1].aborted).toBe(false)
  })

  it("keeps a stale call's settling from releasing a newer call's guard", async () => {
    const older = deferred<void>()
    const newer = deferred<void>()
    const replies = [older, newer]
    let calls = 0
    const action = vi.fn(() => replies[calls++].promise)
    const { result } = renderHook(() => useAsyncAction(action))

    let first!: Promise<void>
    await act(async () => {
      first = result.current.run()
    })
    act(() => result.current.cancel())
    await act(async () => {
      void result.current.run()
    })
    await act(async () => {
      older.resolve()
      await first
    })

    expect(result.current.busy, "the cancelled call freed the newer one's guard").toBe(true)
    await act(async () => {
      await result.current.run()
    })
    expect(action).toHaveBeenCalledTimes(2)
  })

  it("applies nothing once the component has unmounted", async () => {
    const call = deferred<string>()
    let seen: AbortSignal | undefined
    const onSuccess = vi.fn()
    const onError = vi.fn()
    const consoleError = vi.spyOn(console, "error")
    const { result, unmount } = renderHook(() =>
      useAsyncAction(
        (signal: AbortSignal) => {
          seen = signal
          return call.promise
        },
        { onSuccess, onError }
      )
    )

    let pending!: Promise<void>
    await act(async () => {
      pending = result.current.run()
    })
    unmount()
    expect(seen?.aborted).toBe(true)

    call.resolve("late")
    await pending
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it("aborts the signal it hands the call, and an abort is never reported as a failure", async () => {
    const onError = vi.fn()
    const onSuccess = vi.fn()
    const { result } = renderHook(() =>
      useAsyncAction((signal: AbortSignal) => abortable(signal, new Promise<string>(() => {})), {
        onSuccess,
        onError,
      })
    )

    let pending!: Promise<void>
    await act(async () => {
      pending = result.current.run()
    })
    await act(async () => {
      result.current.cancel()
      await pending
    })

    expect(onError).not.toHaveBeenCalled()
    expect(onSuccess).not.toHaveBeenCalled()
    expect(result.current.error).toBeNull()
    expect(result.current.busy).toBe(false)
  })

  it("reports a real failure and frees the guard", async () => {
    const onError = vi.fn()
    let attempt = 0
    const { result } = renderHook(() =>
      useAsyncAction(
        async () => {
          attempt++
          if (attempt === 1) throw new Error("rdap.org returned 503")
          if (attempt === 2) throw "not an error object"
          return "ok"
        },
        { onError }
      )
    )

    await act(async () => {
      await result.current.run()
    })
    expect(result.current.error?.message).toBe("rdap.org returned 503")
    expect(onError).toHaveBeenCalledExactlyOnceWith(result.current.error)
    expect(result.current.busy).toBe(false)

    await act(async () => {
      await result.current.run()
    })
    expect(result.current.error?.message).toBe("not an error object")

    await act(async () => {
      await result.current.run()
    })
    expect(result.current.error, "a successful run clears the last failure").toBeNull()
  })
})
