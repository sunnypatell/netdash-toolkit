import { NetError } from "@/lib/net/request"

const files = new Map<string, Promise<string>>()

// files this site publishes itself: nothing here reaches anyone else
export function loadAsset(path: string): Promise<string> {
  const known = files.get(path)
  if (known) return known
  const file = read(path)
  files.set(path, file)
  // a failed download is worth another try, a finished one never changes
  file.catch(() => files.delete(path))
  return file
}

async function read(path: string): Promise<string> {
  try {
    const response = await fetch(path)
    if (response.ok) return await response.text()
    throw new NetError("unreachable", "this site", `This site did not send ${path}`, {
      status: response.status,
    })
  } catch (error) {
    if (error instanceof NetError) throw error
    const offline = typeof navigator !== "undefined" && navigator.onLine === false
    throw new NetError(
      offline ? "offline" : "unreachable",
      "this site",
      "Could not reach this site",
      {
        cause: error,
      }
    )
  }
}
