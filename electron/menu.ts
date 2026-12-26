import {
  Menu,
  app,
  clipboard,
  shell,
  type BrowserWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
} from "electron"
import { REPO_URL, SITE_NAME } from "@/lib/site"
import { checkForUpdates } from "./updates"

export function goBack(window: BrowserWindow | null): void {
  const history = window?.webContents.navigationHistory
  if (history?.canGoBack()) history.goBack()
}

export function goForward(window: BrowserWindow | null): void {
  const history = window?.webContents.navigationHistory
  if (history?.canGoForward()) history.goForward()
}

type Target = Pick<ContextMenuParams, "isEditable" | "editFlags" | "selectionText" | "linkURL">

// electron shows nothing on a right click unless the app does
export function contextItems(target: Target): MenuItemConstructorOptions[] {
  const { isEditable, editFlags, selectionText, linkURL } = target
  if (isEditable) {
    return [
      { role: "cut", enabled: editFlags.canCut },
      { role: "copy", enabled: editFlags.canCopy },
      { role: "paste", enabled: editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll" },
    ]
  }
  // an address inside the app opens nowhere else
  const link = /^(?:https?|mailto):/.test(linkURL)
  return [
    ...(selectionText.trim() ? [{ role: "copy" as const }] : []),
    ...(link ? [{ label: "Copy Link", click: () => clipboard.writeText(linkURL) }] : []),
  ]
}

export function showContextMenu(window: BrowserWindow, target: ContextMenuParams): void {
  const items = contextItems(target)
  if (items.length > 0) Menu.buildFromTemplate(items).popup({ window })
}

const hiddenKey = (
  role: "zoomIn" | "zoomOut",
  accelerator: string
): MenuItemConstructorOptions => ({
  role,
  accelerator,
  visible: false,
  acceleratorWorksWhenHidden: true,
})

const OPEN_SEARCH = 'document.dispatchEvent(new CustomEvent("netdash:open-command-palette"))'

export function createMenu(current: () => BrowserWindow | null, origin: string): void {
  const isMac = process.platform === "darwin"
  const updates: MenuItemConstructorOptions = {
    label: "Check for Updates…",
    click: () => void checkForUpdates(current()),
  }
  const open = (path: string) => () => {
    void current()?.loadURL(`${origin}${path}`)
  }

  const template: MenuItemConstructorOptions[] = [
    isMac
      ? {
          label: app.name,
          submenu: [
            { role: "about" },
            updates,
            { type: "separator" },
            { role: "services" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        }
      : { label: "File", submenu: [{ role: "quit" }] },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        // electron only knows ctrl and shift with "=", and nothing on the number pad
        hiddenKey("zoomIn", "CmdOrCtrl+="),
        hiddenKey("zoomIn", "CmdOrCtrl+numadd"),
        hiddenKey("zoomOut", "CmdOrCtrl+numsub"),
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      // the window has no toolbar, so without this only a mouse button goes back
      label: "Go",
      submenu: [
        { label: "Back", accelerator: "CmdOrCtrl+[", click: () => goBack(current()) },
        { label: "Forward", accelerator: "CmdOrCtrl+]", click: () => goForward(current()) },
        { type: "separator" },
        { label: "Home", accelerator: "CmdOrCtrl+Shift+H", click: open("/") },
        {
          label: "Find a Tool…",
          accelerator: "CmdOrCtrl+K",
          // the page handles the keystroke itself; registering it here would swallow it
          registerAccelerator: false,
          click: () => {
            const page = current()?.webContents
            // the docs have no tool search, and the home page is one
            if (page && new URL(page.getURL()).pathname.startsWith("/docs/")) open("/")()
            else void page?.executeJavaScript(OPEN_SEARCH)
          },
        },
      ],
    },
    {
      label: "Window",
      submenu: isMac
        ? [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }]
        : [{ role: "minimize" }, { role: "close" }],
    },
    {
      role: "help",
      submenu: [
        { label: "Documentation", click: open("/docs/") },
        { label: "Report a Problem", click: () => void shell.openExternal(`${REPO_URL}/issues`) },
        ...(isMac
          ? []
          : [
              { type: "separator" as const },
              updates,
              { role: "about" as const, label: `About ${SITE_NAME}` },
            ]),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
