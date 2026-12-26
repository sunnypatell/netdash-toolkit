import { cancelled } from "./failure"

export type Limit = <T>(work: () => Promise<T>, signal: AbortSignal) => Promise<T>

// a ceiling for the whole process, since the page can start as many operations as it likes
export function limiter(max: number): Limit {
  let active = 0
  const waiting: (() => void)[] = []

  return async (work, signal) => {
    if (signal.aborted) throw cancelled()
    if (active < max) active++
    else {
      await new Promise<void>((resolve, reject) => {
        const take = () => {
          signal.removeEventListener("abort", leave)
          resolve()
        }
        const leave = () => {
          waiting.splice(waiting.indexOf(take), 1)
          reject(cancelled())
        }
        waiting.push(take)
        signal.addEventListener("abort", leave, { once: true })
      })
    }
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

// a rolling window: one slow item holds up its own slot and nothing else
export async function inParallel<T>(
  items: Iterable<T>,
  width: number,
  signal: AbortSignal,
  work: (item: T) => Promise<void>
): Promise<void> {
  const queue = items[Symbol.iterator]()
  const lane = async () => {
    for (let next = queue.next(); !next.done && !signal.aborted; next = queue.next()) {
      await work(next.value)
    }
  }
  await Promise.all(Array.from({ length: width }, lane))
  if (signal.aborted) throw cancelled()
}
