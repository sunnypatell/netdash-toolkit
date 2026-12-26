// at most `size` jobs at once; the rest wait their turn, and an aborted one gives up its place
export function limiter(size: number) {
  let active = 0
  const queue: (() => void)[] = []

  const next = () => {
    active--
    queue.shift()?.()
  }

  return function run<T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener("abort", leave)
        active++
        job().then(resolve, reject).finally(next)
      }
      const leave = () => {
        const place = queue.indexOf(start)
        if (place >= 0) queue.splice(place, 1)
        reject(signal?.reason)
      }
      if (signal?.aborted) return reject(signal.reason)
      if (active < size) return start()
      signal?.addEventListener("abort", leave, { once: true })
      queue.push(start)
    })
  }
}

// the backup starts when the first source fails or is merely slow, and the first answer wins
export function hedge<T>(
  primary: () => Promise<T>,
  backup: () => Promise<T>,
  signal?: AbortSignal,
  afterMs = 2500
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    let backupStarted = false
    let failures = 0
    let firstError: unknown

    const fail = (error: unknown) => {
      failures++
      firstError ??= error
      if (failures === 2) reject(firstError)
    }
    const startBackup = () => {
      if (backupStarted || signal?.aborted) return
      backupStarted = true
      clearTimeout(timer)
      backup().then(resolve, fail)
    }
    const timer = setTimeout(startBackup, afterMs)
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true }
    )
    primary().then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        fail(error)
        startBackup()
      }
    )
  })
}
