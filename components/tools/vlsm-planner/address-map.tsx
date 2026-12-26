"use client"

import { counted, percentOf } from "@/lib/cidr-workbench"
import {
  blockSize,
  contains,
  countAddresses,
  formatBlock,
  rangeOf,
  type Block,
} from "@/lib/net/cidr"
import { addresses, type Plan } from "@/lib/vlsm-utils"
import { cn } from "@/lib/utils"

type Kind = "planned" | "existing" | "free"

interface Segment {
  kind: Kind
  name: string
  block: Block
  cidr: string
  left: number
  width: number
}

const FILL: Record<Kind, string> = {
  planned: "bg-chart-1",
  existing: "bg-chart-5",
  free: "border-input bg-background border border-dashed",
}
const LEGEND: Record<Kind, string> = {
  planned: "Planned",
  existing: "Already there",
  free: "Free",
}
// percent; below this no screen is wide enough for a name
const LABEL_MIN = 5

function segmentsIn(view: Block, plan: Plan): Segment[] {
  const whole = blockSize(view)
  const share = (value: bigint) => Number((value * 1_000_000n) / whole) / 10_000
  const place = (block: Block) => ({
    block,
    cidr: formatBlock(block),
    left: share(block.base - view.base),
    width: share(blockSize(block)),
  })
  return [
    ...plan.subnets.map((subnet): Segment => ({
      ...place(subnet.block),
      kind: subnet.fixed ? "existing" : "planned",
      name: subnet.name,
    })),
    ...plan.free
      .filter((block) => contains(rangeOf(view), rangeOf(block)))
      .map((block): Segment => ({ ...place(block), kind: "free", name: "Free" })),
  ].sort((a, b) => a.left - b.left)
}

interface AddressMapProps {
  plan: Plan
  // the prefix under the pointer, here or in the tables below
  active: string | null
  onActive: (cidr: string | null) => void
}

// lengths are true to size, so a small subnet in a large parent is a sliver until the closer look
export function AddressMap({ plan, active, onActive }: AddressMapProps) {
  const { parent, focus } = plan
  const views = focus && focus.prefix - parent.prefix >= 2 ? [parent, focus] : [parent]
  const kinds = (["planned", "existing", "free"] as const).filter((kind) =>
    kind === "free"
      ? plan.free.length > 0
      : plan.subnets.some((subnet) => subnet.fixed === (kind === "existing"))
  )
  const pointed = active
    ? segmentsIn(parent, plan).find((segment) => segment.cidr === active)
    : undefined
  return (
    <div className="space-y-4">
      {views.map((view, row) => (
        <Bar
          key={formatBlock(view)}
          view={view}
          title={row === 0 ? "The whole parent" : "Closer look at the part in use"}
          segments={segmentsIn(view, plan)}
          active={active}
          onActive={onActive}
        />
      ))}
      <div className="flex min-h-5 flex-wrap justify-between gap-x-6 gap-y-1 text-xs">
        <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
          {kinds.map((kind) => (
            <li key={kind} className="inline-flex items-center gap-1.5">
              <span className={cn("size-3 rounded-sm", FILL[kind])} aria-hidden="true" />
              {LEGEND[kind]}
            </li>
          ))}
        </ul>
        {pointed && (
          <p aria-hidden="true">
            {pointed.name} <span className="font-mono">{pointed.cidr}</span>,{" "}
            {addresses(blockSize(pointed.block), pointed.block.version)}
          </p>
        )}
      </div>
    </div>
  )
}

function Bar({
  view,
  title,
  segments,
  active,
  onActive,
}: {
  view: Block
  title: string
  segments: Segment[]
  active: string | null
  onActive: (cidr: string | null) => void
}) {
  const cidr = formatBlock(view)
  const taken = segments.filter((segment) => segment.kind !== "free").map(({ block }) => block)
  return (
    <figure className="space-y-1.5">
      <figcaption className="flex flex-wrap justify-between gap-x-4 text-sm">
        <span>{title}</span>
        <span className="text-muted-foreground">
          <span className="font-mono">{cidr}</span>, {addresses(blockSize(view), view.version)}
        </span>
      </figcaption>
      <div
        role="img"
        aria-label={`Map of ${cidr}: ${counted(taken.length, "subnet")} using ${percentOf(countAddresses(taken.map(rangeOf)), blockSize(view))} of it. The tables below list every block.`}
        className="relative h-10"
        onPointerLeave={() => onActive(null)}
      >
        {segments.map((segment) => (
          <div
            key={segment.cidr}
            onPointerEnter={() => onActive(segment.cidr)}
            className={cn(
              "absolute inset-y-0 min-w-px rounded-sm",
              FILL[segment.kind],
              segment.cidr === active && "border-foreground bg-foreground"
            )}
            style={{ left: `${segment.left}%`, width: `calc(${segment.width}% - 2px)` }}
          />
        ))}
      </div>
      <div className="relative h-9 text-xs" aria-hidden="true">
        {segments
          .filter((segment) => segment.width >= LABEL_MIN)
          .map((segment) => (
            <div
              key={segment.cidr}
              className="@container absolute top-0"
              style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
            >
              <span className="hidden truncate pr-2 @min-[3rem]:block">{segment.name}</span>
              <span className="text-muted-foreground hidden truncate pr-2 font-mono @min-[8.5rem]:block">
                {segment.cidr}
              </span>
            </div>
          ))}
      </div>
    </figure>
  )
}
