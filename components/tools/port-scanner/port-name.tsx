"use client"

import { useEffect, useState } from "react"
import { AppLink } from "@/components/app-link"
import { listenerOn, loadRegistry, searchRegistry } from "@/lib/reference/service-ports"

// the full iana list is a separate chunk, asked for only when the short table has no answer
export function usePortNames(ports: readonly number[]): ReadonlyMap<number, string> {
  const [names, setNames] = useState<ReadonlyMap<number, string>>(new Map())
  const unnamed = ports.filter((port) => !listenerOn(port)).join(",")

  useEffect(() => {
    if (!unnamed) return
    let current = true
    loadRegistry().then(
      (registered) => {
        if (!current) return
        const found = unnamed.split(",").flatMap((text): [number, string][] => {
          const port = Number(text)
          // nothing here is tested over sctp, the only way to ng-control on 38412
          const match = searchRegistry(registered, { kind: "port", port }).find(
            ({ transports }) => transports.join() !== "SCTP"
          )
          return match ? [[port, match.name]] : []
        })
        setNames(new Map(found))
      },
      () => {
        // the port number alone still answers the question
      }
    )
    return () => {
      current = false
    }
  }, [unnamed])

  return names
}

export function PortName({ port, names }: { port: number; names: ReadonlyMap<number, string> }) {
  const entry = listenerOn(port)
  const name = entry?.service ?? names.get(port)
  return (
    <>
      <AppLink
        href={`/tools/port-reference/?q=${port}`}
        className="text-link focus-visible:ring-ring tabular rounded-sm font-mono underline-offset-4 outline-none hover:underline focus-visible:ring-2"
      >
        {port}
      </AppLink>
      {name && <span className="text-muted-foreground ml-2 text-sm">{name}</span>}
    </>
  )
}
