"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"

import { cn } from "@/lib/utils"

function Tabs({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  const list = React.useRef<HTMLDivElement>(null)
  const shown = React.useRef<Element | null>(null)
  // a link can open a tab that starts outside the strip on a phone
  React.useEffect(() => {
    const strip = list.current
    const active = strip?.querySelector("[data-state=active]")
    if (!strip || !active || active === shown.current) return
    shown.current = active
    const [outer, inner] = [strip.getBoundingClientRect(), active.getBoundingClientRect()]
    if (inner.left >= outer.left && inner.right <= outer.right) return
    strip.scrollLeft += inner.left - outer.left - (outer.width - inner.width) / 2
  })
  return (
    <TabsPrimitive.List
      ref={list}
      data-slot="tabs-list"
      className={cn(
        "scrollbar-slim text-muted-foreground flex w-full items-stretch gap-1 overflow-x-auto overflow-y-hidden border-b",
        className
      )}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "focus-visible:ring-ring data-[state=active]:border-foreground data-[state=active]:text-foreground hover:text-foreground -mb-px inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      // radix gives the active panel tabIndex={0}, so outline-none alone left it with no focus indicator (2.4.7)
      className={cn(
        "focus-visible:ring-ring flex-1 outline-none focus-visible:ring-[3px] focus-visible:outline-1",
        className
      )}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
