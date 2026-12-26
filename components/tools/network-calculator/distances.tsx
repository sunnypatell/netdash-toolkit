import { Section } from "@/components/net/section"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatSpeed } from "@/lib/data-units"
import { ROUTES, roundTripFloor, tcpLimits, type Limit, type TcpPath } from "@/lib/network-math"
import { msText } from "./verdict"

const LIMIT_NAMES: Record<Limit, string> = { link: "Line", window: "Window", loss: "Loss" }

// the same settings at other distances: why it was fine in the lab
export function Distances({ path, onPick }: { path: TcpPath; onPick: (rtt: string) => void }) {
  return (
    <Section
      title="The same settings elsewhere"
      description="Round trips here are the least physics allows on a straight fibre, or by radio for the satellite. Pick one to use it."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Path</TableHead>
            <TableHead className="text-right">Distance</TableHead>
            <TableHead className="text-right">Round trip</TableHead>
            <TableHead className="text-right">Speed</TableHead>
            <TableHead>Limited by</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {ROUTES.map((route) => {
            const rttMs = roundTripFloor(route.km, route.medium)
            const limits = tcpLimits({ ...path, rttMs })
            if (!limits) return null
            return (
              <TableRow key={route.name}>
                <TableCell className="py-1">
                  <button
                    type="button"
                    onClick={() => onPick(msText(rttMs))}
                    className="text-link focus-visible:ring-ring min-h-8 rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {route.name}
                  </button>
                </TableCell>
                <TableCell className="tabular text-right font-mono">
                  {route.km.toLocaleString("en-US")} km
                </TableCell>
                <TableCell className="tabular text-right font-mono">{msText(rttMs)}</TableCell>
                <TableCell className="tabular text-right font-mono">
                  {formatSpeed(limits.bitsPerSecond)}
                </TableCell>
                <TableCell>{LIMIT_NAMES[limits.limitedBy]}</TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Section>
  )
}
