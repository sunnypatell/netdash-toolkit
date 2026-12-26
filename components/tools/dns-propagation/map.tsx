"use client"

import { useCallback, useMemo, useState } from "react"
import { WorldMap } from "@/components/net/world-map"
import { useEscape } from "@/components/use-escape"
import { LAND_ROWS, MAP_STEP, MAP_TOP } from "@/lib/net/map-land"
import type { Group, GroupState, Vote } from "@/lib/net/dns-propagation"
import { cn } from "@/lib/utils"

const WIDTH = 360
const HEIGHT = LAND_ROWS.length * MAP_STEP

export const STATE_MARK: Record<GroupState, string> = {
  current: "bg-success text-success-foreground",
  old: "bg-warning text-warning-foreground",
  regional: "bg-primary text-primary-foreground",
  filtered: "bg-muted-foreground text-background",
  unclear: "bg-muted-foreground text-background",
}

interface Mark {
  vote: Vote
  group: Group | null
  x: number
  y: number
}

// neighbours in europe share a few pixels, so marks step aside until each one shows
function spread(marks: Mark[], gap = 14): Mark[] {
  const moved = marks.map((mark) => ({ ...mark }))
  for (let round = 0; round < 40; round++) {
    for (let i = 0; i < moved.length; i++) {
      for (let j = i + 1; j < moved.length; j++) {
        const dx = moved[j].x - moved[i].x || 0.1
        const dy = moved[j].y - moved[i].y
        const distance = Math.hypot(dx, dy)
        if (distance >= gap) continue
        const push = (gap - distance) / 2 / distance
        moved[i].x -= dx * push
        moved[i].y -= dy * push
        moved[j].x += dx * push
        moved[j].y += dy * push
      }
    }
  }
  return moved.map((mark) => ({
    ...mark,
    x: Math.min(WIDTH - 6, Math.max(6, mark.x)),
    y: Math.min(HEIGHT - 6, Math.max(6, mark.y)),
  }))
}

export function AnswerMap({
  groups,
  votes,
  label,
}: {
  groups: readonly Group[]
  votes: readonly Vote[]
  label: string
}) {
  const [active, setActive] = useState<string | null>(null)
  const clear = useCallback(() => setActive(null), [])
  useEscape(active !== null, clear)
  const marks = useMemo(
    () =>
      spread(
        votes.flatMap((vote) =>
          vote.latitude === undefined || vote.longitude === undefined
            ? []
            : [
                {
                  vote,
                  group: groups.find((group) => group.votes.includes(vote)) ?? null,
                  x: vote.longitude + WIDTH / 2,
                  y: MAP_TOP + MAP_STEP / 2 - vote.latitude,
                },
              ]
        )
      ),
    [groups, votes]
  )
  const current = marks.find((mark) => mark.vote.id === active)

  return (
    <div className="relative" onPointerLeave={clear}>
      <WorldMap points={[]} label={label} />
      <div aria-hidden="true">
        {marks.map(({ vote, group, x, y }) => (
          <span
            key={vote.id}
            onPointerEnter={() => setActive(vote.id)}
            className={cn(
              "ring-background absolute flex size-3.5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full font-mono text-[0.5625rem] leading-none font-bold ring-1 sm:size-4.5 sm:text-[0.6875rem]",
              group?.state !== "current" && "z-1",
              group
                ? STATE_MARK[group.state]
                : vote.pending
                  ? "bg-muted text-muted-foreground"
                  : "bg-background text-destructive ring-destructive rounded-[3px]"
            )}
            style={{ left: `${(x / WIDTH) * 100}%`, top: `${(y / HEIGHT) * 100}%` }}
          >
            {group ? group.letter : vote.pending ? "" : "\u00d7"}
          </span>
        ))}
        {current && (
          <span
            className="bg-popover text-popover-foreground pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-md"
            style={{
              left: `${Math.min(80, Math.max(20, (current.x / WIDTH) * 100))}%`,
              top: `calc(${(current.y / HEIGHT) * 100}% - 0.75rem)`,
            }}
          >
            <span className="font-medium">{current.vote.label}</span>{" "}
            {current.group
              ? `answer ${current.group.letter}`
              : current.vote.pending
                ? "waiting"
                : "no answer"}
          </span>
        )}
      </div>
    </div>
  )
}
