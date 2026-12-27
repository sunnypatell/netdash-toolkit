import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { Facts, Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { ResultCard } from "@/components/ui/result-card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  describeIPv6,
  eui64Address,
  lengthOf,
  linkLocalFromMac,
  SEVERAL_BLOCKS,
  type AddressPart,
  type IPv6Input,
  type IPv6Report,
} from "@/lib/ipv6-address"
import type { MacInfo } from "@/lib/mac-format"
import {
  bigIntToAddress,
  blockAt,
  blockSize,
  formatBlock,
  lastAddress,
  reverseZones,
  type Block,
} from "@/lib/net/cidr"
import { SubnetPlan } from "./subnet-plan"

type Address = NonNullable<IPv6Input["address"]>

const ROUTED = {
  Yes: "Yes, if its network is announced",
  No: "No",
  Varies: "Depends on the network",
} as const

function whatItIs({ kind, embedded, group, scope }: IPv6Report): string {
  const [first] = embedded
  switch (kind.range) {
    case "::/128":
      return "the unspecified address, used before a device has one of its own"
    case "::1/128":
      return "the loopback address, this machine itself"
    case "::ffff:0:0/96":
      return `the IPv4 address ${first.address} written as IPv6`
    case "64:ff9b::/96":
      return `the IPv4 address ${first.address}, reached through a NAT64 translator`
    case "2001::/32":
      return `a Teredo tunnel address for a client at ${first.address}`
    case "2002::/16":
      return `a 6to4 address of the site at ${first.address}`
    case "2000::/3":
      return "a global unicast address"
    case "2001:db8::/32":
    case "3fff::/20":
      return "a documentation address, for examples only"
    case "fd00::/8":
      return "a unique local address, private to one site"
    case "fe80::/10":
      return "a link-local address, valid on one link only"
    case "ff00::/8":
      return group
        ? `the ${group.name} group, ${scope.toLowerCase()} scope`
        : `a multicast group, ${scope === "Not assigned" ? "with a scope nobody assigned" : `${scope.toLowerCase()} scope`}`
    default:
      return `in the ${kind.name} block`
  }
}

const count = (value: bigint) =>
  value < 10n ** 15n ? value.toLocaleString("en-US") : `2^${value.toString(2).length - 1}`

function whatNetwork(block: Block, { kind }: IPv6Report): string {
  const inside =
    block.prefix === 0
      ? "every IPv6 address, the default route"
      : kind.name === SEVERAL_BLOCKS
        ? `a /${block.prefix} network that spans several blocks, each with its own rules`
        : kind.range === "::/0"
          ? `a /${block.prefix} network in space reserved by the IETF`
          : `a /${block.prefix} network in ${kind.range}, ${kind.name}`
  if (block.prefix > 64) return `${inside}. It holds ${count(blockSize(block))} addresses`
  if (block.prefix === 64) return `${inside}. It is one standard subnet`
  return `${inside}. It holds ${count(1n << BigInt(64 - block.prefix))} subnets of /64`
}

export function addressAnswer(address: Address): { subject: string; sentence: string } {
  const length = lengthOf(address)
  const network = length < 128
  const report = describeIPv6(address.text, length)
  const { interfaceId } = report
  const block = blockAt(address.value, address.prefix ?? 64, 6)
  const device =
    interfaceId && ["eui-64", "isatap", "written-ipv4"].includes(interfaceId.kind)
      ? ` Its interface ID ${interfaceId.says}.`
      : ""
  return {
    subject: network ? formatBlock(block) : report.compressed,
    sentence: `is ${network ? whatNetwork(block, report) : whatItIs(report)}.${device}`,
  }
}

export function AddressReport({ address, mac }: { address: Address; mac: MacInfo | null }) {
  const report = describeIPv6(address.text, lengthOf(address))
  const { interfaceId, kind } = report
  const block = blockAt(address.value, address.prefix ?? 64, 6)
  const { subject, sentence } = addressAnswer(address)
  const showNetwork = address.prefix !== null || report.solicitedNode !== null

  return (
    <div className="space-y-8">
      <Answer spoken={`${subject} ${sentence}`}>
        <strong className="font-mono break-all">{subject}</strong> {sentence}
      </Answer>

      <div className="grid gap-x-10 gap-y-8 xl:grid-cols-2">
        <ResultCard
          title="Written out"
          data={[
            { label: "Compressed", value: report.compressed },
            { label: "Expanded", value: report.expanded },
            { label: "Reverse name", value: report.reverse },
            {
              label: "In a URL",
              value: `http://[${report.compressed}]/`,
              description: address.zone ? "Browsers reject a zone in a URL." : undefined,
            },
          ]}
        />
        <ResultCard
          title="What it is"
          data={[
            {
              label: "Block",
              value: kind.range,
              description: `${kind.name}, ${kind.rfc}. ${kind.description}.`,
            },
            { label: "Scope", value: report.scope, copyable: false },
            { label: "Routed on the internet", value: ROUTED[report.routable], copyable: false },
            ...(address.zone
              ? [
                  {
                    label: "Zone",
                    value: address.zone,
                    description: "Names an interface on one machine, not part of the address.",
                  },
                ]
              : []),
            ...(report.group
              ? [{ label: "Group", value: report.group.name, description: report.group.use }]
              : []),
            ...(report.groupMac ? [{ label: "Ethernet address", value: report.groupMac }] : []),
            ...(report.solicitedNode
              ? [
                  {
                    label: "Solicited-node group",
                    value: report.solicitedNode,
                    description: "Where neighbours ask for its MAC address.",
                  },
                ]
              : []),
          ]}
        />
      </div>

      {interfaceId && (
        <Section title="Interface ID">
          <div className="max-w-prose space-y-2 text-sm text-pretty">
            <p className="font-medium">The last 64 bits: this ID {interfaceId.says}.</p>
            <p className="text-muted-foreground">{interfaceId.why}</p>
            {interfaceId.mac && (
              <p>
                <AppLink
                  href={`/tools/oui-lookup/?q=${encodeURIComponent(interfaceId.mac)}`}
                  className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                >
                  Find who made {interfaceId.mac}
                </AppLink>
              </p>
            )}
          </div>
        </Section>
      )}

      {report.parts.length > 0 && (
        <Section title="Bit by bit">
          <Parts parts={report.parts} />
        </Section>
      )}

      {report.embedded.length > 0 && (
        <Section title="IPv4 inside it">
          <Facts
            items={report.embedded.map((item) => ({
              label: item.label,
              value: <Entity value={item.address} />,
            }))}
          />
        </Section>
      )}

      {mac && <FromMac block={block} mac={mac} />}

      {showNetwork && (
        <ResultCard
          title={`Its /${block.prefix} network`}
          description={
            address.prefix === null ? "No length was given, so this is the usual /64." : undefined
          }
          data={[
            { label: "Network", value: formatBlock(block) },
            { label: "First address", value: bigIntToAddress(block.base, 6) },
            { label: "Last address", value: bigIntToAddress(lastAddress(block), 6) },
            { label: "Addresses", value: count(blockSize(block)) },
            { label: "Reverse zone", value: reverseZones(block).join(", ") },
          ]}
        />
      )}

      {address.prefix !== null && address.prefix < 64 && <SubnetPlan block={block} />}
    </div>
  )
}

function FromMac({ block, mac }: { block: Block; mac: MacInfo }) {
  const title = `With MAC ${mac.colon.toLowerCase()}`
  if (mac.isMulticast) {
    return (
      <Section title={title}>
        <p className="text-sm">
          That is a group address, so no device makes an IPv6 address from it.
        </p>
      </Section>
    )
  }
  return (
    <ResultCard
      title={title}
      description={
        block.prefix > 64
          ? `A /${block.prefix} leaves too few bits for an address made from a MAC. That needs a /64 or shorter.`
          : undefined
      }
      data={[
        ...(block.prefix > 64
          ? []
          : [
              {
                label: "Address in this network",
                value: eui64Address(bigIntToAddress(block.base, 6), mac.colon, block.prefix),
                description:
                  block.prefix < 64 ? `In the first /64 of ${formatBlock(block)}.` : undefined,
              },
            ]),
        { label: "Link-local address", value: linkLocalFromMac(mac.colon) },
      ]}
    />
  )
}

function Parts({ parts }: { parts: readonly AddressPart[] }) {
  return (
    <Table aria-label="Parts of the address">
      <TableHeader>
        <TableRow>
          <TableHead>Bits</TableHead>
          <TableHead>Part</TableHead>
          <TableHead>Hex</TableHead>
          <TableHead>Meaning</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {parts.map((part) => (
          <TableRow key={part.from}>
            <TableCell className="tabular text-muted-foreground font-mono text-[0.8125rem]">
              {part.from} to {part.to - 1}
            </TableCell>
            <TableCell className="font-medium">{part.label}</TableCell>
            <TableCell className="font-mono text-[0.8125rem]">
              {part.hex.match(/.{1,4}(?=(?:.{4})*$)/g)!.join(" ")}
            </TableCell>
            <TableCell className="min-w-56 whitespace-normal">{part.meaning}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
