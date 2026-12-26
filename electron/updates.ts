import { app, dialog, net, shell, type BrowserWindow } from "electron"
import { REPO_URL, SITE_NAME } from "@/lib/site"

const LATEST = `https://api.github.com/repos/${new URL(REPO_URL).pathname.slice(1)}/releases/latest`

// -1, 0 or 1, on the numbers alone; a pre-release sorts below the version it leads to
export function compareVersions(a: string, b: string): number {
  const parse = (text: string) => {
    const [core, pre] = text.replace(/^v/, "").split("-", 2)
    return [...core.split(".").map((part) => Number(part) || 0), pre ? 0 : 1]
  }
  const [left, right] = [parse(a), parse(b)]
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return Math.sign(difference)
  }
  return 0
}

// only when asked: the app sends nothing in the background
export async function checkForUpdates(window: BrowserWindow | null): Promise<void> {
  const show = (options: Electron.MessageBoxOptions) =>
    window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)
  const current = app.getVersion()
  try {
    const response = await net.fetch(LATEST, { headers: { accept: "application/vnd.github+json" } })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const { tag_name: tag } = (await response.json()) as { tag_name?: unknown }
    if (typeof tag !== "string") throw new Error("GitHub sent no version")
    if (compareVersions(tag, current) <= 0) {
      await show({
        type: "info",
        title: SITE_NAME,
        message: "You have the latest version.",
        detail: `${SITE_NAME} ${current}`,
      })
      return
    }
    const { response: chosen } = await show({
      type: "info",
      title: SITE_NAME,
      message: `Version ${tag.replace(/^v/, "")} is out.`,
      detail: `You have ${current}. The download page has the installer for this system.`,
      buttons: ["Open the download page", "Later"],
      defaultId: 0,
      cancelId: 1,
    })
    if (chosen === 0) await shell.openExternal(`${REPO_URL}/releases/latest`)
  } catch (error) {
    await show({
      type: "warning",
      title: SITE_NAME,
      message: "Could not check for a new version.",
      detail: `${error instanceof Error ? error.message : String(error)}. The releases are listed at ${REPO_URL}/releases.`,
    })
  }
}
