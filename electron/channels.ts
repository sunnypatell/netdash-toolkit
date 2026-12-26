export const CHANNELS = {
  run: "netdash:run",
  cancel: "netdash:cancel",
  event: "netdash:event",
} as const

// how the main process hands the preload its two constants
export const ORIGIN_FLAG = "--netdash-origin="
export const VERSION_FLAG = "--netdash-version="
