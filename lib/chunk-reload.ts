const LAST_RELOAD = "netdash-chunk-reload"
const QUIET_MS = 5 * 60_000

const CHUNK_MESSAGE =
  /failed to load chunk|loading (?:css )?chunk|dynamically imported module|importing a module script failed/i

// a tab left open across a deploy asks for files that no longer exist
export function isChunkError(error: unknown): boolean {
  return (
    error instanceof Error && (error.name === "ChunkLoadError" || CHUNK_MESSAGE.test(error.message))
  )
}

// true when the page is on its way out. a file that is really gone cannot cause a loop
export function reloadForNewBuild(now = Date.now()): boolean {
  if (navigator.onLine === false) return false
  try {
    if (now - Number(sessionStorage.getItem(LAST_RELOAD)) < QUIET_MS) return false
    sessionStorage.setItem(LAST_RELOAD, String(now))
  } catch {
    // nowhere to remember the reload means nothing would stop the next one
    return false
  }
  window.location.reload()
  return true
}
