// AbortSignal.any is missing before safari 17.4, firefox 124 and chrome 116
export function anySignal(...signals: readonly AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === "function") return AbortSignal.any([...signals])
  const joined = new AbortController()
  for (const signal of signals) {
    const pass = () => joined.abort(signal.reason)
    if (signal.aborted) pass()
    else signal.addEventListener("abort", pass, { once: true, signal: joined.signal })
  }
  return joined.signal
}
