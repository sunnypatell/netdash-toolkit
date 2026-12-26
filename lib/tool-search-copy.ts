// the words people type into a search engine, which are not always the tool's own name.
// a slug missing here falls back to the registry's title and description
export const TOOL_SEARCH_COPY: Record<string, { title: string; description: string }> = {
  "subnet-calculator": {
    title: "Subnet calculator for IPv4 and IPv6",
    description:
      "Turn an address and prefix into its network, broadcast, host range, mask and wildcard, for IPv4 and IPv6. It answers as you type.",
  },
  "cidr-workbench": {
    title: "CIDR merge, exclude and range tool",
    description:
      "Merge, subtract, compare and split lists of IP prefixes, turn address ranges into CIDR, and export the result for an ACL or firewall.",
  },
  "vlsm-planner": {
    title: "VLSM calculator and subnet planner",
    description:
      "Paste names and host counts to fit every subnet into one IPv4 or IPv6 block, see the free space that is left, and copy the config.",
  },
  "ip-converter": {
    title: "IP address converter",
    description:
      "Convert an IPv4 or IPv6 address between dotted, decimal, hex, octal, binary and URL forms, one at a time or as a list, and see who reads it differently.",
  },
  "ip-enumerator": {
    title: "CIDR and IP range to address list",
    description:
      "List every address in a prefix, range or wildcard, skip the ones you do not want, and copy the list as lines, commas, JSON or PowerShell.",
  },
  "ipv6-tools": {
    title: "IPv6 calculator: decode and subnet",
    description:
      "Compress or expand an IPv6 address, decode the MAC or IPv4 address inside it, plan subnets, and make a private /48 of your own.",
  },
  "conflict-checker": {
    title: "IP address conflict finder",
    description:
      "Paste ARP tables, DHCP leases and switch tables to find two devices using one address, and the switch port each of them sits on.",
  },
  "random-generator": {
    title: "Random IP, MAC, port and UUID generator",
    description:
      "Generate random IPv4, IPv6 and MAC addresses, private IPv6 prefixes, ports, and UUID v4 or v7, one or many at a time.",
  },
  "mac-formatter": {
    title: "MAC address format converter",
    description:
      "Convert MAC addresses between colon, hyphen, dot and plain notation, one at a time or across a whole list or config.",
  },
  "subnet-mask-converter": {
    title: "Subnet mask to CIDR converter",
    description:
      "Convert between prefix length, subnet mask, wildcard mask and hex, or find the smallest subnet that fits a number of hosts.",
  },
  "routing-tools": {
    title: "OSPF, EIGRP and static route tools",
    description:
      "Work out OSPF cost and EIGRP metrics, build static route configuration, and compare administrative distances.",
  },
  "dhcp-options": {
    title: "DHCP option 43, 82 and 121 encoder",
    description:
      "Encode DHCP options 43, 119, 121 and more for nine servers, and decode any option, relay option 82 included.",
  },
  "reference-hub": {
    title: "Networking cheat sheet",
    description:
      "Search ports, protocols, status codes, TCP flags, DSCP, DNS and BGP values and reserved ranges in one box, each with a plain explanation.",
  },
  "oui-lookup": {
    title: "MAC address vendor lookup",
    description:
      "Find who made a device from its MAC address, look up a whole ARP table at once, or list a vendor's prefixes. Uses the IEEE registry.",
  },
  "port-reference": {
    title: "TCP and UDP port number list",
    description:
      "Search ports by number, name or range to see what runs there, who the port is assigned to, and whether it is safe to expose.",
  },
  "cidr-reference": {
    title: "CIDR and subnet mask cheat sheet",
    description:
      "Every IPv4 prefix from /0 to /32 with its mask, wildcard and usable hosts, including what AWS, Azure and Google Cloud leave you.",
  },
  "protocol-reference": {
    title: "Protocol headers, ICMP types and numbers",
    description:
      "See the headers of Ethernet, IP, TCP, UDP and DNS field by field, and look up IP protocol numbers and what each ICMP type and code means.",
  },
  "ipv6-reference": {
    title: "IPv6 address types cheat sheet",
    description:
      "IPv6 address types, reserved prefixes and notation rules in one searchable page, from link-local and ULA to multicast.",
  },
  "password-generator": {
    title: "Password and passphrase generator",
    description:
      "Generate passwords, passphrases, WiFi keys and PINs in your browser, and see how long each would take to guess. Nothing is sent or stored.",
  },
}
