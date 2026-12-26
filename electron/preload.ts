import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron"
import type { DesktopBridge } from "@/types/desktop"
import { CHANNELS, ORIGIN_FLAG, VERSION_FLAG } from "./channels"

const flag = (name: string) =>
  process.argv.find((entry) => entry.startsWith(name))?.slice(name.length) ?? ""

const run: DesktopBridge["run"] = (op, args, onEvent) => {
  const id = crypto.randomUUID()
  const forward = (_event: IpcRendererEvent, target: string, value: unknown) => {
    if (target === id) onEvent?.(value as Parameters<typeof onEvent>[0])
  }
  if (onEvent) ipcRenderer.on(CHANNELS.event, forward)
  return {
    done: ipcRenderer
      .invoke(CHANNELS.run, id, op, args)
      .finally(() => ipcRenderer.off(CHANNELS.event, forward)),
    cancel: () => ipcRenderer.send(CHANNELS.cancel, id),
  }
}

// the main process checks the sender of every call too; this keeps the name off any other page
if (`${location.protocol}//${location.host}` === flag(ORIGIN_FLAG)) {
  contextBridge.exposeInMainWorld("netdash", {
    platform: process.platform as DesktopBridge["platform"],
    version: flag(VERSION_FLAG),
    run,
  } satisfies DesktopBridge)
}
