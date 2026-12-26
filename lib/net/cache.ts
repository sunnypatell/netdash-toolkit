// shared answers, so a report and the tool it links to never spend a visitor's quota twice

interface Entry {
  value: unknown
  expiresAt: number
}

interface Flight {
  promise: Promise<unknown>
  controller: AbortController
  waiting: number
}

const MAX_ENTRIES = 300
const STORAGE_PREFIX = "netdash-cache:"

const entries = new Map<string, Entry>()
const flights = new Map<string, Flight>()

export interface CacheOptions {
  ttlMs: number
  // keeps the answer across reloads of this tab, for services with a small daily quota
  persist?: boolean
}

function readStored(key: string): Entry | undefined {
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + key)
    if (!raw) return undefined
    const entry = JSON.parse(raw) as Entry
    if (typeof entry.expiresAt === "number" && entry.expiresAt > Date.now()) return entry
    sessionStorage.removeItem(STORAGE_PREFIX + key)
  } catch {
    // blocked or corrupt storage only costs a refetch
  }
  return undefined
}

function remember(key: string, value: unknown, { ttlMs, persist }: CacheOptions) {
  const entry = { value, expiresAt: Date.now() + ttlMs }
  entries.delete(key)
  entries.set(key, entry)
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string)
  if (!persist) return
  try {
    sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry))
  } catch {
    // full storage: the in-memory copy still serves this page
  }
}

export function peek<T>(key: string): T | undefined {
  const entry = entries.get(key)
  if (entry && entry.expiresAt > Date.now()) return entry.value as T
  if (entry) entries.delete(key)
  return undefined
}

// one request per key however many callers ask, and it is dropped only once all of them have left
export function cached<T>(
  key: string,
  options: CacheOptions,
  load: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason)

  const hit = peek<T>(key)
  if (hit !== undefined) return Promise.resolve(hit)
  const stored = options.persist ? readStored(key) : undefined
  if (stored) {
    entries.set(key, stored)
    return Promise.resolve(stored.value as T)
  }

  let flight = flights.get(key)
  if (!flight) {
    const controller = new AbortController()
    const started: Flight = {
      controller,
      waiting: 0,
      promise: load(controller.signal).then(
        (value) => {
          if (flights.get(key) === started) flights.delete(key)
          remember(key, value, options)
          return value
        },
        (error: unknown) => {
          if (flights.get(key) === started) flights.delete(key)
          throw error
        }
      ),
    }
    flights.set(key, started)
    flight = started
  }

  const joined = flight
  joined.waiting++
  return new Promise<T>((resolve, reject) => {
    const leave = () => {
      joined.waiting--
      if (joined.waiting === 0 && flights.get(key) === joined) {
        flights.delete(key)
        joined.controller.abort()
      }
      reject(signal?.reason)
    }
    signal?.addEventListener("abort", leave, { once: true })
    joined.promise.then(
      (value) => {
        signal?.removeEventListener("abort", leave)
        resolve(value as T)
      },
      (error: unknown) => {
        signal?.removeEventListener("abort", leave)
        reject(error)
      }
    )
  })
}

export function clearCache() {
  entries.clear()
}
