"use client"

import type { SyncState } from "@/contexts/project-context"
import { count } from "@/lib/projects/format"

const clock = (at: number) =>
  new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })

export function syncText({ status, pending, checkedAt }: SyncState): string {
  const waiting = pending > 0 ? `${count(pending, "change")} waiting` : ""
  if (status === "syncing") return "Syncing"
  if (status === "offline") {
    return ["Your account cannot be reached", waiting].filter(Boolean).join(", ")
  }
  if (status === "quota") {
    return ["Sync is over its free daily quota", waiting || "it resumes later"].join(", ")
  }
  if (waiting) return waiting
  return checkedAt ? `Synced at ${clock(checkedAt)}` : "Synced"
}
