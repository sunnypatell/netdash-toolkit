import { Section } from "@/components/net/section"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { DISTANCES, DISTANCE_VENDORS } from "@/lib/routing"

export function AdminDistancePanel() {
  return (
    <Section
      title="Default administrative distances"
      description="When two sources offer the same prefix, the router installs the one with the lowest value. A backup static route needs a value above the protocol it stands behind, such as 111 behind OSPF on Cisco. Junos and Huawei call this preference."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Route source</TableHead>
            {DISTANCE_VENDORS.map((vendor) => (
              <TableHead key={vendor} scope="col" className="text-right">
                {vendor}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {DISTANCES.map(({ source, values }) => (
            <TableRow key={source}>
              <TableHead scope="row" className="text-foreground font-medium">
                {source}
              </TableHead>
              {values.map((value, index) => (
                <TableCell key={DISTANCE_VENDORS[index]} className="tabular text-right">
                  {value ?? <span className="text-muted-foreground font-sans">none</span>}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-muted-foreground max-w-3xl text-sm text-pretty">
        On Cisco, 255 means the source is never used. None means that system has no such route or
        documents no value for it.
      </p>
    </Section>
  )
}
