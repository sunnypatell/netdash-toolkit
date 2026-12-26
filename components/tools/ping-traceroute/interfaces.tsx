"use client"

import { useEffect, useState } from "react"
import { RotateCw } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Facts, Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { runDesktop } from "@/lib/desktop"
import {
  addressRows,
  machineSentence,
  onlyHere,
  portRows,
  whoCanReach,
  type AddressRow,
} from "@/lib/this-machine"
import type { DesktopOps, ListeningPort } from "@/types/desktop"

type Settings = DesktopOps["interfaces"]["result"]

interface Machine {
  settings: Settings
  ports: ListeningPort[] | null
}

const SCOPES: Record<AddressRow["scope"], string> = {
  global: "Public",
  private: "Private",
  "link-local": "Link-local",
  loopback: "Loopback",
}

// desktop only: no browser api lists a machine's own interfaces or open ports
export default function InterfacesPanel() {
  const [local, setLocal] = useState(false)
  const { run, data, error, busy } = useRun<[], Machine>(async ({ signal, update }) => {
    const settings = await runDesktop("interfaces", {}, { signal })
    update({ settings, ports: null })
    const { ports } = await runDesktop("listening", {}, { signal })
    return { settings, ports }
  })
  useEffect(() => run(), [run])

  const addresses = data ? addressRows(data.settings) : []
  const sentence = data ? machineSentence(data.settings) : ""
  const all = data?.ports ?? []
  const everything = portRows(all)
  const outward = portRows(all.filter((port) => !onlyHere(port)))
  const ports = local ? everything : outward
  const hidden = everything.length - outward.length

  return (
    <div className="space-y-8">
      {error !== null && <RunError error={error} onRetry={run} />}
      {!data && busy && <LoadingRows rows={6} label="Reading the network settings" />}
      {data && (
        <>
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <Answer spoken={sentence} className="min-w-0 flex-1">
                {sentence}
              </Answer>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => run()}
                disabled={busy}
              >
                <RotateCw aria-hidden="true" />
                Read again
              </Button>
            </div>
            <Facts
              items={[
                { label: "Router", value: data.settings.gateway ?? "Not found", mono: true },
                {
                  label: "DNS servers",
                  value: data.settings.dnsServers.join(", ") || "Not found",
                  mono: true,
                },
              ]}
            />
          </div>

          <Section
            title="Addresses"
            aside={
              <CopyButton
                value={addresses
                  .map((row) => [row.name, `${row.address}/${row.prefix}`, row.mac].join("\t"))
                  .join("\n")}
                label="addresses"
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Interface</TableHead>
                  <TableHead>Address</TableHead>
                  <TableHead>Reach</TableHead>
                  <TableHead>MAC address</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {addresses.map((row) => (
                  <TableRow key={`${row.name} ${row.address}`}>
                    <TableCell>{row.name}</TableCell>
                    <TableCell className="font-mono">
                      {row.scope === "global" ? <Entity value={row.address} /> : row.address}
                      <span className="text-muted-foreground">/{row.prefix}</span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{SCOPES[row.scope]}</TableCell>
                    <TableCell className="font-mono">{row.mac}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>

          {data.ports === null ? (
            busy && <LoadingRows rows={4} label="Reading the open ports" />
          ) : (
            <Section
              title="Open ports on this machine"
              description="Programs listening right now. A firewall can still block one that is listed here."
              aside={
                <CopyButton
                  value={ports
                    .map((row) =>
                      [row.port, row.protocol, row.addresses.join(" "), row.process].join("\t")
                    )
                    .join("\n")}
                  label="open ports"
                />
              }
            >
              {hidden > 0 && (
                <label className="flex w-fit items-center gap-2 py-1 text-sm">
                  <Checkbox checked={local} onCheckedChange={(value) => setLocal(value === true)} />
                  Include {hidden} that only this machine can reach
                </label>
              )}
              {ports.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  No program accepts connections from other machines.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-right">Port</TableHead>
                      <TableHead>Protocol</TableHead>
                      <TableHead>Program</TableHead>
                      <TableHead>Reachable from</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ports.map((row) => (
                      <TableRow key={row.key}>
                        <TableCell className="tabular text-right font-mono">{row.port}</TableCell>
                        <TableCell>{row.protocol.toUpperCase()}</TableCell>
                        <TableCell>
                          {row.process || "Not readable by this account"}
                          {row.pid !== undefined && (
                            <span className="text-muted-foreground"> ({row.pid})</span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {whoCanReach(row.addresses)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
          )}
        </>
      )}
    </div>
  )
}
