"use client"

import { useMemo } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Crosshair } from "lucide-react"
import { ResultCard } from "@/components/ui/result-card"
import { longestPrefixMatch, parseRoutingTable } from "@/lib/routing"

interface LongestMatchPanelProps {
  table: string
  address: string
  onTableChange: (next: string) => void
  onAddressChange: (next: string) => void
}

const EXAMPLE_TABLE = `Gateway of last resort is 198.51.100.1 to network 0.0.0.0

S*    0.0.0.0/0 [1/0] via 198.51.100.1
      192.0.2.0/24 is variably subnetted, 3 subnets, 3 masks
O IA     192.0.2.0/24 [110/20] via 198.51.100.2, 00:01:12, GigabitEthernet0/1
                      [110/20] via 198.51.100.6, 00:01:12, GigabitEthernet0/2
C        192.0.2.64/26 is directly connected, GigabitEthernet0/0
L        192.0.2.65/32 is directly connected, GigabitEthernet0/0
D EX     203.0.113.0/24 [170/3328] via 198.51.100.2, 1w2d, GigabitEthernet0/1`

export function LongestMatchPanel({
  table,
  address,
  onTableChange,
  onAddressChange,
}: LongestMatchPanelProps) {
  const parsed = useMemo(() => parseRoutingTable(table), [table])
  const match = useMemo(
    () => (address.trim() ? longestPrefixMatch(parsed.routes, address) : null),
    [parsed, address]
  )
  const addressError = match && "error" in match ? match.error : null
  const result = match && !("error" in match) ? match : null
  const skipped = parsed.skipped.length > 0
  const bestLines = new Set(result?.best.map((r) => r.line))

  const data = result
    ? [
        { label: "Address", value: result.address },
        {
          label: "Longest match",
          value: result.best.length ? result.best.map((r) => r.prefix).join(", ") : "None",
          highlight: true,
          description: result.explanation,
        },
        {
          label: "Next hop",
          value:
            result.best
              .flatMap((r) => r.nextHops)
              .filter((hop, i, all) => all.indexOf(hop) === i)
              .join("; ") || (result.best.length ? "Not given in the table" : "Dropped"),
        },
        {
          label: "Candidates",
          value: `${result.candidates.length} of ${parsed.routes.length} routes`,
          copyable: false,
        },
      ]
    : []

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Crosshair className="h-5 w-5" aria-hidden="true" />
              Longest Prefix Match
            </CardTitle>
            <CardDescription>
              Which route a router uses for an address, and every other route that also contains it
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="route-lpm-table">Routing table</Label>
              <Textarea
                id="route-lpm-table"
                className="min-h-56 font-mono text-xs"
                placeholder={"192.0.2.0/24 198.51.100.1\n0.0.0.0/0 198.51.100.254"}
                spellCheck={false}
                value={table}
                onChange={(e) => onTableChange(e.target.value)}
                aria-describedby={
                  skipped ? "route-lpm-table-hint route-lpm-skipped" : "route-lpm-table-hint"
                }
              />
              <p id="route-lpm-table-hint" className="text-muted-foreground text-xs">
                Paste show ip route or show ipv6 route output, ip route lines, or one &quot;prefix
                [next-hop]&quot; per line. Codes, the gateway line and subnet headers are ignored.
              </p>
              {skipped && (
                <p id="route-lpm-skipped" className="text-warning text-sm">
                  Could not read line{parsed.skipped.length === 1 ? "" : "s"}{" "}
                  {parsed.skipped.map((s) => s.line).join(", ")}: no prefix with a length or mask.
                </p>
              )}
            </div>

            <div className="space-y-1">
              <Label htmlFor="route-lpm-address">Destination address</Label>
              <Input
                id="route-lpm-address"
                className="font-mono"
                placeholder="192.0.2.70"
                value={address}
                onChange={(e) => onAddressChange(e.target.value)}
                aria-invalid={addressError !== null}
                aria-describedby={addressError ? "route-lpm-address-error" : undefined}
              />
              {addressError && (
                <p id="route-lpm-address-error" className="text-destructive text-sm">
                  {addressError}
                </p>
              )}
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onTableChange(EXAMPLE_TABLE)
                if (!address.trim()) onAddressChange("192.0.2.70")
              }}
            >
              Load example
            </Button>
          </CardContent>
        </Card>

        {/* ResultCard owns the announcement; a wrapper here nests one live region in another */}
        <ResultCard
          title="Route Lookup"
          emptyHint="Paste a routing table and an address - the matching route appears here."
          data={data}
        />
      </div>

      {result && result.candidates.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>All Candidates</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableCaption>
                  Every route containing {result.address}, most specific first
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Prefix</TableHead>
                    <TableHead>Length</TableHead>
                    <TableHead>Next hop</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead>Line</TableHead>
                    <TableHead>Result</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.candidates.map((route) => (
                    <TableRow key={`${route.line}-${route.prefix}`}>
                      <TableCell className="font-mono">{route.prefix}</TableCell>
                      <TableCell className="tabular">/{route.length}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {route.nextHops.join("; ") || "-"}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {[route.source, route.preference].filter(Boolean).join(" ") || "-"}
                      </TableCell>
                      <TableCell className="tabular">{route.line}</TableCell>
                      <TableCell>
                        {bestLines.has(route.line) ? (
                          <Badge variant="success">Longest match</Badge>
                        ) : (
                          <span className="text-muted-foreground text-xs">Shorter, not used</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export default LongestMatchPanel
