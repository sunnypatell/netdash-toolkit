"use client"

import { useEffect } from "react"
import { CopyButton } from "@/components/ui/copy-button"
import { FindingList } from "@/components/net/findings"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Facts, Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { runDesktop } from "@/lib/desktop"
import { adapterAddresses } from "@/lib/net/providers/connection"
import { nonPublicReason } from "@/lib/net/target"
import type { DesktopOps } from "@/types/desktop"

type Settings = DesktopOps["interfaces"]["result"]

interface Device extends Settings {
  // the first hop inside the provider that uses carrier-grade nat space
  carrierHop?: string
}

const isCarrier = (ip: string | null) => ip !== null && nonPublicReason(ip) === "carrier-grade NAT"

// desktop only: a browser cannot read local settings or walk the path out
export default function ThisDevice() {
  const { run, data, error, busy } = useRun<[], Device>(async ({ signal, update }) => {
    const settings = await runDesktop("interfaces", {}, { signal })
    update(settings)
    const path = await runDesktop(
      "trace",
      { host: "1.1.1.1", maxHops: 5, rounds: 1 },
      { signal }
    ).catch(() => null)
    const carrierHop = path?.hops.find((hop) => isCarrier(hop.ip))?.ip
    return { ...settings, ...(carrierHop ? { carrierHop } : {}) }
  })
  useEffect(() => run(), [run])

  return (
    <Section title="On your own network">
      {error !== null && <RunError error={error} onRetry={run} />}
      {!data && busy && <LoadingRows rows={2} label="Reading the network settings" />}
      {data && (
        <>
          <Facts
            items={[
              ...adapterAddresses(data).map(({ name, addresses }) => ({
                label: name,
                mono: true,
                value: addresses.map((address) => {
                  const ip = address.replace(/\/\d+$/, "")
                  return (
                    <span key={address} className="flex items-center gap-1">
                      <span className="min-w-0 break-all">{ip}</span>
                      <CopyButton value={ip} label={`${name} address ${ip}`} />
                    </span>
                  )
                }),
              })),
              { label: "Router", value: data.gateway ?? "Not found", mono: true },
              {
                label: "DNS servers",
                value: data.dnsServers.join(", ") || "Not found",
                mono: true,
              },
            ]}
          />
          {data.carrierHop && (
            <FindingList
              findings={[
                {
                  id: "carrier-hop",
                  severity: "info",
                  title: "Your provider probably shares one public address between customers",
                  evidence: `${data.carrierHop} is on the way out`,
                  why: "That range is reserved for carrier-grade NAT, behind which port forwarding on your router does not work. A mesh VPN such as Tailscale uses the same range, and so do some providers inside their own network.",
                },
              ]}
            />
          )}
        </>
      )}
    </Section>
  )
}
