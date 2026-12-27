"use client"

import { Entity } from "@/components/net/entity"
import { Facts, Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import { Progress } from "@/components/ui/progress"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatMs } from "@/lib/net/globalping/results"
import { formatPortRanges, isUdpOnly, type DeviceScan } from "@/lib/port-probe"
import { PortName, usePortNames } from "./port-name"
import { StateMark } from "./state-mark"
import { WorthClosing } from "./worth-closing"

// the export has every port
const RANGES_SHOWN = 20

const number = (value: number) => value.toLocaleString("en-US")

export default function DeviceResult({ scan, busy }: { scan: DeviceScan; busy: boolean }) {
  const { open, rest, done, total, ip } = scan
  const names = usePortNames(open.map((report) => report.port))
  const others = [
    { label: `${number(rest.closed.length)} refused`, ports: rest.closed },
    { label: `${number(rest.filtered.length)} gave no answer`, ports: rest.filtered },
    { label: `${number(rest.unreachable.length)} unreachable`, ports: rest.unreachable },
  ].filter(({ ports }) => ports.length > 0)

  return (
    <div className="space-y-8">
      {busy && (
        <div className="max-w-xl space-y-1.5">
          <Progress value={(done / total) * 100} aria-label="Ports tested" />
          <p className="text-muted-foreground tabular text-sm">
            {number(done)} of {number(total)} ports tested
          </p>
        </div>
      )}

      {open.length > 0 && (
        <Section
          title="Open ports"
          aside={
            <CopyButton value={open.map((report) => report.port).join(",")} label="open ports" />
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Port</TableHead>
                <TableHead>State</TableHead>
                <TableHead className="text-right">Connected in</TableHead>
                <TableHead>What it said</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {open.map((report) => (
                <TableRow key={report.port}>
                  <TableCell className="whitespace-normal">
                    <PortName port={report.port} names={names} />
                  </TableCell>
                  <TableCell>
                    <StateMark state="open" />
                  </TableCell>
                  <TableCell className="tabular text-right font-mono">
                    {report.ms === undefined ? "" : formatMs(report.ms)}
                  </TableCell>
                  <TableCell className="font-mono text-xs break-all whitespace-normal">
                    {report.banner}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-muted-foreground max-w-prose text-sm text-pretty">
            Names come from the port number. The banner, when there is one, is what the service
            itself sent.
          </p>
        </Section>
      )}

      {!busy && (
        <>
          <WorthClosing
            ports={open.map((report) => report.port).filter((port) => !isUdpOnly(port))}
            description="Fine on a trusted network. Make sure none of these is reachable from the internet."
          />
          {others.length > 0 && (
            <Section title="Everything else">
              <Facts
                items={[
                  ...(ip && ip !== scan.host
                    ? [{ label: "Address tested", value: <Entity value={ip} /> }]
                    : []),
                  ...others.map(({ label, ports }) => ({
                    label,
                    value: formatPortRanges(ports, RANGES_SHOWN),
                    mono: true,
                  })),
                ]}
                className="grid-cols-1"
              />
            </Section>
          )}
        </>
      )}
    </div>
  )
}
