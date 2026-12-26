import { Section } from "@/components/net/section"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { LAYER_KINDS, calculateStack, parseStack, type Layer } from "@/lib/mtu"
import { partsText } from "./stack-editor"

const ENTRIES: readonly [string, string][] = [
  ["PPPoE", "pppoe"],
  ["VLAN tag, frame limited", "vlan:fixed"],
  ["MPLS, one label", "mpls"],
  ["GRE", "gre"],
  ["IP in IP", "ipip"],
  ["6in4", "6in4"],
  ["WireGuard", "wireguard"],
  ["OpenVPN over UDP", "openvpn"],
  ["IPsec, AES-GCM or ChaCha20", "esp"],
  ["IPsec, AES-CBC with SHA-256", "esp:sha256"],
  ["IPsec, AES-CBC with SHA-1", "esp:sha1"],
  ["IPsec, AES-CBC with SHA-384", "esp:sha384"],
  ["IPsec, AES-CBC with SHA-512", "esp:sha512"],
  ["L2TP", "l2tp"],
  ["VXLAN", "vxlan"],
  ["Geneve, no options", "geneve"],
]

export function OverheadTable({
  linkMtu,
  onAdd,
}: {
  linkMtu: number
  onAdd: (layer: Layer) => void
}) {
  return (
    <Section
      title="What each layer costs"
      description={`At a link MTU of ${linkMtu}. IPsec is in tunnel mode without NAT traversal; its cost shifts a little with the MTU, because the cipher works in whole blocks. Pick a layer to add it.`}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Layer</TableHead>
            <TableHead className="text-right">Over IPv4</TableHead>
            <TableHead className="text-right">Over IPv6</TableHead>
            <TableHead>Made of, over IPv4</TableHead>
            <TableHead>Defined in</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {ENTRIES.map(([name, text]) => {
            const [layer] = parseStack(text)
            const kind = LAYER_KINDS.find((candidate) => candidate.id === layer.kind)!
            const { rows, overhead } = calculateStack(linkMtu, [layer])
            const hasOuter = kind.options.some((option) => option.id === "outer")
            const overV6 = hasOuter
              ? calculateStack(linkMtu, parseStack(`${text}:v6`)).overhead
              : null
            return (
              <TableRow key={text}>
                <TableCell className="py-1">
                  <button
                    type="button"
                    onClick={() => onAdd(layer)}
                    className="text-link focus-visible:ring-ring min-h-8 rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                  >
                    {name}
                  </button>
                </TableCell>
                <TableCell className="tabular text-right font-mono">{overhead}</TableCell>
                <TableCell className="tabular text-right font-mono">
                  {overV6 ?? <span className="text-muted-foreground font-sans">same</span>}
                </TableCell>
                <TableCell>{partsText(rows[0].parts)}</TableCell>
                <TableCell className="text-muted-foreground">{kind.source}</TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Section>
  )
}
