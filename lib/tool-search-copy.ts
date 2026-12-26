// the words people type into a search engine, which are not always the tool's own name.
// a slug missing here falls back to the registry's title and description
export const TOOL_SEARCH_COPY: Record<string, { title: string; description: string }> = {
  lookup: {
    title: "IP, domain and ASN lookup",
    description:
      "Look up an IP address, domain, prefix or AS number: owner, location, DNS, hosting, routing and reputation from public sources, on one page.",
  },
  "dns-tools": {
    title: "DNS lookup, all records at once",
    description:
      "Look up A, AAAA, MX, TXT, NS, CNAME and other DNS records in one go, with a DNSSEC check, a resolver comparison and a trace from the root.",
  },
  "whois-lookup": {
    title: "WHOIS lookup for domains and IPs",
    description:
      "See who holds a domain, IP address or AS number, the registrar and status codes, and when the domain expires. Checks up to 20 domains at once.",
  },
  "ssl-checker": {
    title: "SSL certificate checker",
    description:
      "Check the certificate a site really sends: who issued it, which names it covers, the chain and the days left, and how to fix what is wrong.",
  },
  "email-diagnostics": {
    title: "SPF, DKIM and DMARC checker",
    description:
      "Check SPF, DKIM, DMARC, MTA-STS, DANE and BIMI for a domain, see whether it can be spoofed, and copy the records that stop it.",
  },
  "subdomain-finder": {
    title: "Subdomain finder",
    description:
      "Find the subdomains of a domain from public records, see which ones still resolve, and spot aliases that point at nothing.",
  },
  "lookalike-domains": {
    title: "Lookalike domain checker",
    description:
      "Find registered domains that imitate yours through typos, swapped letters or lookalike characters, and see which of them accept mail.",
  },
  "blocklist-check": {
    title: "IP and domain blacklist check",
    description:
      "See whether an IP address or domain is on the mail and abuse blocklists, what each listing means, and where to ask for removal.",
  },
  "cve-lookup": {
    title: "CVE lookup",
    description:
      "Look up a CVE: how severe it is, whether attackers already use it, how likely an attack is, and which products and versions are affected.",
  },
  "ioc-extractor": {
    title: "IOC extractor and defanger",
    description:
      "Paste any text to pull out IP addresses, domains, links, hashes and CVEs, then defang them or export CSV, JSON or STIX 2.1.",
  },
  "email-header-analyzer": {
    title: "Email header analyzer",
    description:
      "Paste raw email headers to see who really sent a message, every hop and its delay, and whether SPF, DKIM, DMARC and ARC passed.",
  },
  "ping-traceroute": {
    title: "Online ping and traceroute",
    description:
      "Ping or traceroute a host from cities around the world, and see the latency, the packet loss and the path the packets take.",
  },
  "dns-propagation": {
    title: "DNS propagation checker",
    description:
      "See whether a DNS change has reached resolvers around the world, who still has the old answer, and how long until it clears.",
  },
  "my-connection": {
    title: "What is my IP address?",
    description:
      "See your public IPv4 and IPv6 address, your provider and rough location, a WebRTC leak test, and what a website learns when you visit.",
  },
  "speed-test": {
    title: "Internet speed test",
    description:
      "Measure download, upload and latency, get a bufferbloat grade, and see what your connection is good for. Nothing to install.",
  },
  "port-scanner": {
    title: "Open port checker",
    description:
      "Check whether a port is open, closed or filtered from the internet, test port forwarding, and see the open ports Shodan last recorded.",
  },
  "network-tester": {
    title: "Is it my internet or the website?",
    description:
      "Checks DNS, IPv4, IPv6 and the site you cannot reach, step by step, then says in plain words what is down and what to do next.",
  },
  "http-headers": {
    title: "HTTP header checker",
    description:
      "Read the response headers of any address in plain words: the server, caching, cookies, compression and timing. You can paste raw headers too.",
  },
  "security-headers": {
    title: "Security headers checker",
    description:
      "Grade a site's security headers the way MDN Observatory does, review its Content Security Policy, and copy the lines your server needs.",
  },
  "redirect-checker": {
    title: "Redirect checker",
    description:
      "See where a short or suspicious link really ends, and every redirect on the way, without opening it. Finds loops and HTTPS downgrades.",
  },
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
  "mtu-calculator": {
    title: "MTU and MSS calculator",
    description:
      "Work out the MTU and TCP MSS left inside PPPoE, GRE, IPsec, WireGuard or VXLAN, and copy the MSS clamp commands for your router.",
  },
  "bandwidth-calculator": {
    title: "Bandwidth and transfer time calculator",
    description:
      "Work out how long a file or backup takes to move, the speed you need to finish on time, and how much bandwidth a site uses.",
  },
  "cable-calculator": {
    title: "Fiber loss and cable length calculator",
    description:
      "Find which copper or fiber cable carries your speed over your distance, then check the fiber loss budget and the PoE voltage drop.",
  },
  "vlan-manager": {
    title: "VLAN planner and switch config generator",
    description:
      "Plan VLANs, access ports and trunks in one place, catch mistakes such as duplicate IDs, and copy the switch configuration.",
  },
  "routing-tools": {
    title: "Route lookup, OSPF and static route tools",
    description:
      "Paste a routing table to see which route wins for an address, convert static routes between vendors, and work out OSPF cost and EIGRP metrics.",
  },
  "acl-generator": {
    title: "ACL generator for routers and firewalls",
    description:
      "Build standard and extended access control lists, have the rules checked for mistakes, and copy the configuration for your device.",
  },
  "wireless-tools": {
    title: "WiFi channel planner and link budget",
    description:
      "See the 2.4, 5 and 6 GHz WiFi channels your country allows, DFS included, and work out link budgets, data rates and dBm to mW.",
  },
  "wifi-qr": {
    title: "WiFi QR code generator",
    description:
      "Make a QR code that joins your WiFi network when a phone scans it, and save it as PNG or SVG. The password never leaves your browser.",
  },
  "data-unit-converter": {
    title: "Data unit converter: MB, MiB, Mbit",
    description:
      "Convert between bits, bytes, KB, MB, GB, TB and the binary units KiB, MiB, GiB and TiB, and see why the two never match.",
  },
  "uptime-calculator": {
    title: "Uptime and SLA downtime calculator",
    description:
      "Turn an uptime such as 99.9% into allowed downtime, track an error budget, and work out the combined SLA of services that depend on each other.",
  },
  "network-calculator": {
    title: "TCP throughput calculator",
    description:
      "See why a transfer is slower than the line: work out TCP throughput from window size, distance and packet loss, and the window a link needs.",
  },
  "dhcp-options": {
    title: "DHCP option 43, 82 and 121 encoder",
    description:
      "Encode DHCP options 43, 119, 121 and more for eight servers, and decode any option, relay option 82 included.",
  },
  "dns-record-builder": {
    title: "SPF, DMARC and DNS record generator",
    description:
      "Build SPF, DKIM, DMARC, MTA-STS, CAA, TLSA, SRV and HTTPS records, checked as you type and ready to paste into your zone.",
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
  "user-agent-parser": {
    title: "User agent parser",
    description:
      "Paste a user agent, request headers or a whole log file to see the browsers, systems and crawlers in it, or read your own.",
  },
  "hash-generator": {
    title: "SHA-256 hash generator and checker",
    description:
      "Hash text or files with SHA-256, SHA-512, SHA-3, MD5 or CRC32, and check a download against its published checksum. Files stay on your device.",
  },
  "password-generator": {
    title: "Password and passphrase generator",
    description:
      "Generate passwords, passphrases, WiFi keys and PINs in your browser, and see how long each would take to guess. Nothing is sent or stored.",
  },
  "base64-encoder": {
    title: "Base64 encode and decode",
    description:
      "Encode text or files to Base64, or decode Base64, Base64url, Base32, Base58, hex and data URLs. Files stay on your device.",
  },
  "url-encoder": {
    title: "URL encoder, decoder and parser",
    description:
      "Take a URL apart, edit its query parameters, remove tracking, and percent-encode or decode text. It answers as you type.",
  },
  "json-formatter": {
    title: "JSON formatter and validator",
    description:
      "Format, validate and repair JSON, search it with JSONPath, and convert it to YAML or CSV. Your data is never uploaded.",
  },
  "jwt-decoder": {
    title: "JWT decoder and signature check",
    description:
      "Decode a JSON Web Token, read its claims, see whether it has expired and check its signature. The token never leaves your browser.",
  },
  "timestamp-converter": {
    title: "Unix timestamp converter",
    description:
      "Convert a Unix timestamp to a date and back in any time zone, and read the time inside a Snowflake ID or a UUID.",
  },
  "cron-parser": {
    title: "Cron expression explainer",
    description:
      "Read a cron expression in plain words, see its next runs in any time zone, or build a schedule and convert it to another format.",
  },
  "regex-tester": {
    title: "Regex tester",
    description:
      "Test a JavaScript regular expression on your own text, with every group listed, a replace preview and the pattern explained in words.",
  },
  "color-converter": {
    title: "Color converter: HEX, RGB, HSL, OKLCH",
    description:
      "Convert a color between HEX, RGB, HSL, OKLCH and CMYK, check whether text in it is readable, and build a palette from it.",
  },
  "lorem-generator": {
    title: "Lorem ipsum and sample log generator",
    description:
      "Generate placeholder text by the paragraph, sentence or word, or sample host names, addresses and log lines that belong to no one.",
  },
  "certificate-decoder": {
    title: "Certificate and CSR decoder",
    description:
      "Decode X.509 certificates, signing requests and keys in PEM or DER, and check that a key matches. Nothing is uploaded.",
  },
  "packet-decoder": {
    title: "Packet decoder for hex dumps",
    description:
      "Paste a hex dump of a packet and read every header field, from Ethernet to TLS, byte by byte, with the checksums verified.",
  },
}
