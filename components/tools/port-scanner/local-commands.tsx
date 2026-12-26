import { CommandList } from "@/components/net/command-list"
import { Section } from "@/components/net/section"
import { OUTSIDE_PORT_LIMIT, formatPortRanges } from "@/lib/port-probe"

// a page cannot open a socket on the lan, but the machine it runs on has everything it needs
export default function LocalCommands({
  host,
  ports,
  desktop,
}: {
  host: string
  ports: readonly number[]
  desktop: boolean
}) {
  const port = ports[0] ?? 443
  // the first two take one port, which says nothing about a range
  const few = ports.length <= OUTSIDE_PORT_LIMIT
  const range = ports.length > 0 ? `-p ${formatPortRanges(ports).replaceAll(" ", "")} ` : ""
  const commands = [
    ...(few
      ? [
          { where: "Windows PowerShell", text: `Test-NetConnection ${host} -Port ${port}` },
          { where: "macOS or Linux", text: `nc -vz -w 5 ${host} ${port}` },
        ]
      : []),
    { where: "Nmap, any system", text: `nmap ${host.includes(":") ? "-6 " : ""}${range}${host}` },
  ]
  return (
    <Section
      title="Commands to run there"
      description={
        desktop
          ? "Or choose From this device above and scan it here."
          : "The desktop app scans local addresses too."
      }
    >
      <CommandList commands={commands} />
    </Section>
  )
}
