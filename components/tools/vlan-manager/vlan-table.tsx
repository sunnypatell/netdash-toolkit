import { Section } from "@/components/net/section"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { countAddresses, formatBlock, rangeOf } from "@/lib/net/cidr"
import type { PortLine, Vlan, VlanSubnet } from "@/lib/vlan/model"
import { countPorts } from "@/lib/vlan/ports"

// the list as it was understood, which is where a misread line shows up
export function VlanTable({
  vlans,
  ports,
}: {
  vlans: readonly Vlan[]
  ports: readonly PortLine[]
}) {
  return (
    <Section title="The plan">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">ID</TableHead>
            <TableHead scope="col">Name</TableHead>
            <TableHead scope="col">Subnet</TableHead>
            <TableHead scope="col">Gateway</TableHead>
            <TableHead scope="col" className="text-right">
              Hosts
            </TableHead>
            <TableHead scope="col" className="text-right">
              Access ports
            </TableHead>
            <TableHead scope="col">On trunks</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {vlans.map((vlan) => (
            <TableRow key={vlan.id}>
              <TableCell className="tabular font-mono font-medium">{vlan.id}</TableCell>
              <TableCell>{vlan.name || <None text="No name" />}</TableCell>
              <TableCell className="font-mono">
                {vlan.subnets.length > 0 ? (
                  vlan.subnets.map((subnet) => (
                    <span key={formatBlock(subnet.block)} className="block">
                      {formatBlock(subnet.block)}
                    </span>
                  ))
                ) : (
                  <None text="None" />
                )}
              </TableCell>
              <TableCell className="font-mono">
                {vlan.subnets.map((subnet) => (
                  <span key={formatBlock(subnet.block)} className="block whitespace-nowrap">
                    {subnet.gateway}
                    {!subnet.stated && (
                      <span className="text-muted-foreground font-sans text-xs"> assumed</span>
                    )}
                  </span>
                ))}
              </TableCell>
              <TableCell className="tabular text-right">
                {vlan.subnets.map((subnet) => (
                  <span key={formatBlock(subnet.block)} className="block">
                    {hostsLeft(subnet)}
                  </span>
                ))}
              </TableCell>
              <TableCell className="tabular text-right">
                {ports
                  .filter((port) => port.access === vlan.id || port.voice === vlan.id)
                  .reduce((sum, port) => sum + countPorts(port.runs), 0)}
              </TableCell>
              <TableCell>{trunksOf(vlan, ports)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

const None = ({ text }: { text: string }) => <span className="text-muted-foreground">{text}</span>

// what is left once the gateway has its address
function hostsLeft({ block }: VlanSubnet): string {
  if (block.version === 6) return "2^" + String(128 - block.prefix)
  const total = Number(countAddresses([rangeOf(block)]))
  return (block.prefix >= 31 ? total - 1 : total - 3).toLocaleString("en-US")
}

function trunksOf(vlan: Vlan, ports: readonly PortLine[]) {
  const trunks = ports.filter((port) => port.mode === "trunk")
  const tagged = trunks.filter(
    (port) => port.native !== vlan.id && (port.allowed === "all" || port.allowed.includes(vlan.id))
  )
  const native = trunks.filter((port) => port.native === vlan.id)
  if (tagged.length === 0 && native.length === 0) return <None text="None" />
  return [
    ...tagged.map((port) => port.text),
    ...native.map((port) => `${port.text} (native)`),
  ].join(", ")
}
