import { Answer } from "@/components/ui/answer"
import { ResultCard } from "@/components/ui/result-card"
import { eui64InterfaceId, linkLocalFromMac, solicitedNode } from "@/lib/ipv6-address"
import type { MacInfo } from "@/lib/mac-format"

export const macSentence = (mac: MacInfo) =>
  mac.isMulticast
    ? "is a group address, so no device makes an IPv6 address from it."
    : `makes the link-local address ${linkLocalFromMac(mac.colon)}.`

export function MacReport({ mac }: { mac: MacInfo }) {
  const written = mac.colon.toLowerCase()
  if (mac.isMulticast) {
    const sentence = macSentence(mac)
    return (
      <Answer spoken={`${written} ${sentence}`}>
        <strong className="font-mono">{written}</strong> {sentence}
      </Answer>
    )
  }
  const linkLocal = linkLocalFromMac(mac.colon)
  return (
    <div className="space-y-8">
      <Answer spoken={`${written} ${macSentence(mac)}`}>
        <strong className="font-mono">{written}</strong> makes the link-local address{" "}
        <strong className="font-mono break-all">{linkLocal}</strong>.
      </Answer>
      <ResultCard
        title="Made from this MAC"
        data={[
          { label: "Link-local address", value: linkLocal },
          {
            label: "Interface ID",
            value: eui64InterfaceId(mac.colon),
            description:
              "fffe goes in the middle and the second-lowest bit of the first byte flips (RFC 4291).",
          },
          { label: "Solicited-node group", value: solicitedNode(linkLocal) },
        ]}
      />
      <p className="max-w-prose text-sm text-pretty">
        Not every device uses these. Windows, macOS, iOS, Android and many Linux systems pick a
        random interface ID instead, so that the MAC address stays private. Routers, switches,
        printers and servers often do use them.
      </p>
    </div>
  )
}
