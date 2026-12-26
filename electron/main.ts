import * as path from "path"
import { BrowserWindow, app, nativeTheme, screen, session, shell } from "electron"
import { SITE_NAME, THEME_COLORS } from "@/lib/site"
import { registerAppScheme, serveApp } from "./app-protocol"
import { ORIGIN_FLAG, VERSION_FLAG } from "./channels"
import { createMenu, goBack, goForward, showContextMenu } from "./menu"
import { hasOldStorage, migrateStorage } from "./migration"
import { appOrigin, decideNavigation, isPermissionAllowed, originOf } from "./navigation"
import { registerNetwork, shutdownNetwork } from "./network/ipc"
import { placeWindow, readState, saveState } from "./state"

// never in a packaged app: an environment variable must not decide what the window loads
const isDev = !app.isPackaged && process.env.NODE_ENV === "development"
const ORIGIN = appOrigin(isDev)

let mainWindow: BrowserWindow | null = null
let started = false

function openOutside(url: string): boolean {
  const decision = decideNavigation(url, ORIGIN)
  if (decision.action === "external") void shell.openExternal(decision.url)
  return decision.action === "allow"
}

// every page this process shows, including ones no code here created
function lockDown(contents: Electron.WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    // there is one window, so a page of the app meant for a new tab opens in this one
    if (openOutside(url)) setImmediate(() => contents.loadURL(url).catch(() => {}))
    return { action: "deny" }
  })
  // links and scripts, then the server's own redirects; preload would run on wherever they lead
  contents.on("will-navigate", (event) => {
    if (!openOutside(event.url)) event.preventDefault()
  })
  contents.on("will-redirect", (event) => {
    if (event.isMainFrame && !openOutside(event.url)) event.preventDefault()
  })
  contents.on("will-attach-webview", (event) => event.preventDefault())
}

function lockDownSession(): void {
  const { defaultSession } = session
  defaultSession.setPermissionRequestHandler((_contents, permission, decide) =>
    decide(isPermissionAllowed(permission))
  )
  defaultSession.setPermissionCheckHandler((_contents, permission) =>
    isPermissionAllowed(permission)
  )
  defaultSession.setDevicePermissionHandler(() => false)
}

function createWindow(): void {
  const { bounds, maximized } = readState()
  const { workArea } = screen.getPrimaryDisplay()
  const others = screen.getAllDisplays().map((display) => display.workArea)
  const place = placeWindow(bounds, [workArea, ...others], { width: 1400, height: 900 })
  const window = new BrowserWindow({
    ...place,
    minWidth: 400,
    minHeight: 480,
    title: SITE_NAME,
    // windows and macos take it from the program itself
    ...(process.platform === "linux" && !isDev
      ? { icon: path.join(__dirname, "../out/icons/icon-512.png") }
      : {}),
    // the first frame matches the theme the page will paint
    backgroundColor: nativeTheme.shouldUseDarkColors ? THEME_COLORS.dark : THEME_COLORS.light,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      // it would fetch its dictionaries from google as soon as someone types
      spellcheck: false,
      preload: path.join(__dirname, "preload.js"),
      additionalArguments: [`${ORIGIN_FLAG}${ORIGIN}`, `${VERSION_FLAG}${app.getVersion()}`],
    },
  })
  mainWindow = window

  window.once("ready-to-show", () => {
    if (maximized) window.maximize()
    window.show()
  })
  const opened = window.getNormalBounds()
  window.on("close", () => {
    const now = window.getNormalBounds()
    const resized = now.width !== opened.width || now.height !== opened.height
    // a scaled display opens a few pixels larger than asked, which would add up launch by launch
    const { width, height } = resized ? now : place
    saveState({ bounds: { x: now.x, y: now.y, width, height }, maximized: window.isMaximized() })
  })
  window.on("closed", () => {
    mainWindow = null
  })
  window.webContents.on("context-menu", (_event, target) => showContextMenu(window, target))
  // the side buttons of a mouse, and the trackpad swipe on macos
  window.on("app-command", (_event, command) => {
    if (command === "browser-backward") goBack(window)
    if (command === "browser-forward") goForward(window)
  })
  window.on("swipe", (_event, direction) => {
    if (direction === "right") goBack(window)
    if (direction === "left") goForward(window)
  })

  void window.loadURL(`${ORIGIN}/`)
  if (isDev) window.webContents.openDevTools({ mode: "detach" })
}

function focusWindow(): void {
  // a second launch can arrive while the first is still copying old storage
  if (!started) return
  if (!mainWindow) return createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
}

async function start(upgraded: boolean): Promise<void> {
  app.setAppUserModelId("com.sunnypatell.netdash-toolkit")
  app.setAboutPanelOptions({ applicationName: SITE_NAME, applicationVersion: app.getVersion() })
  lockDownSession()
  if (!isDev) {
    serveApp(path.join(__dirname, "../out"))
    await migrateStorage(upgraded)
  }
  registerNetwork(({ sender, senderFrame }) =>
    Boolean(
      mainWindow &&
      sender === mainWindow.webContents &&
      senderFrame &&
      senderFrame === sender.mainFrame &&
      originOf(senderFrame.url) === ORIGIN
    )
  )
  createMenu(() => mainWindow, ORIGIN)
  createWindow()
  started = true
  app.on("activate", focusWindow)
}

if (app.requestSingleInstanceLock()) {
  registerAppScheme()
  app.on("web-contents-created", (_event, contents) => lockDown(contents))
  app.on("second-instance", focusWindow)
  app.on("window-all-closed", () => {
    // the hidden window of the migration closes before there is another
    if (started && process.platform !== "darwin") app.quit()
  })
  // a scan's sockets and child processes would otherwise outlive the window
  app.on("before-quit", shutdownNetwork)
  const upgraded = hasOldStorage()
  void app.whenReady().then(() => start(upgraded))
} else {
  app.quit()
}
