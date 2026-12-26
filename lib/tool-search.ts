import type { ToolDefinition } from "@/lib/registry/types"

// what people type for a tool that its own name and keywords do not say, most likely tool first
export const TOOL_ALIASES: Record<string, string> = {
  "my-connection":
    "ip|my ip|what is my ip|whats my ip|what is my ip address|my ip address|public ip|external ip|wan ip|show my ip|ip leak test|dns leak test|webrtc leak test|vpn test|my isp|who is my isp|ipv6 test|am i on ipv6|nat type|am i using a vpn|is my vpn working|proxy check|which dns am i using|where am i|internet provider|my ipv6|what is my ipv6 address|do i have ipv6|am i leaking dns",
  lookup:
    "ip lookup|ip info|ipinfo|geoip|ip geolocation|ip location|where is this ip|who owns this ip|asn lookup|as number|bgp lookup|bgp looking glass|osint|domain info|abuse contact|rpki|peeringdb|threat intel|hosting provider|arin|ripe|apnic|lacnic|afrinic|shodan|censys|ip address location|ip address located|ip country|trace ip address|website hosted|who hosts this website|hosted by",
  "dns-tools":
    "dns|dns lookup|dns records|dns query|dig|nslookup|mx record|txt record|a record|cname lookup|reverse dns|reverse lookup|ptr lookup|dnssec|name server|nameserver|doh|soa|soa record|ns record|aaaa record|naptr|ds record|check dns|mx records|hostname to ip|domain to ip|website to ip|website ip address|ip to hostname|resolve hostname",
  "whois-lookup":
    "whois|who is|domain owner|who owns this domain|domain registration|domain expiry|when does a domain expire|registrar|domain age|rdap|domain availability|is domain available|domain name|who owns this website|domain|domain taken|domain registered|domain expiration|domain renewal|how old is this domain",
  "ssl-checker":
    "ssl|tls|https|ssl checker|ssl check|ssl test|tls test|tls version|certificate checker|certificate expiry|cert check|check certificate|ssl labs|openssl s_client|when does my certificate expire|certificate expire|certificate expires|certificate expired|certificate expiration|cert expiry|certificate valid|website certificate|certificate chain|not secure|certificate|ssl certificate|ssl expiration|certificate renewal|your connection is not private|cipher suites|tls ciphers",
  "email-diagnostics":
    "email|mail|spf|dkim|dmarc|spf checker|dkim checker|dmarc checker|mx lookup|mxtoolbox|email spoofing|can my domain be spoofed|smtp test|mail server|email security|email deliverability|bimi|mta-sts|mail in spam|email in spam|emails in spam|emails in junk|check spf record|check dkim record|check dmarc record|mail goes to spam|emails go to spam",
  "subdomain-finder":
    "subdomains|subdomain finder|find subdomains|subdomain enumeration|crt.sh|certificate transparency",
  "lookalike-domains":
    "typosquatting|lookalike|phishing domain|dnstwist|homograph|similar domains|fake domain|fake domains|fake website|domain impersonation|domain squatting|copycat domain|domain like mine|domains like mine",
  "blocklist-check":
    "blacklist|blacklist check|ip blacklist|am i blacklisted|spam check|rbl|dnsbl|ip reputation|spamhaus|is this website safe|is this site safe|blacklisted|blacklists|email blacklist|server blacklisted|scam site|scam website",
  "cve-lookup":
    "cve|vulnerability|exploit|cvss|epss|kev|nvd|log4shell|heartbleed|log4j|cisa kev|security advisory|vulnerabilities|security vulnerabilities|known vulnerabilities|exploited vulnerabilities|vulnerable",
  "ioc-extractor":
    "ioc|defang|refang|defang url|defang ip|hxxp|stix|unwrap safelinks|cyberchef|extract ips|extract urls|indicators|log parser|parse log|virustotal|malware|virus|threat hunting|extract emails|ips from text|extract ip addresses",
  "email-header-analyzer":
    "email header|email headers|mail headers|message header analyzer|phishing email|trace email|who sent this email|eml|is this email real|scam email|fake email|email come from|email source",
  "ping-traceroute":
    "ping|pings|icmp|traceroute|trace route|tracert|mtr|latency test|ping test|global ping|looking glass|packet loss|latency|lag|network latency",
  "dns-propagation":
    "dns propagation|dns checker|whatsmydns|has my dns updated|dns not updating|worldwide dns|global dns",
  "speed-test":
    "speed|speed test|speedtest|internet speed|wifi speed|bandwidth test|bufferbloat|download speed|upload speed|jitter|fast.com|slow wifi|internet test|wifi test",
  "port-scanner":
    "port|open port|port check|port checker|port scan|is my port open|port forwarding|canyouseeme|nmap|telnet|firewall test|open ports",
  "network-tester":
    "is it down|down for everyone|down detector|is my internet down|internet not working|no internet|why is my internet slow|network troubleshooting|connection test|captive portal|network diagnostics|site down|website down|is my site down|website not loading|outage|internet|website|internet working|internet keeps dropping|connect to internet|cant open website|website wont open|is it just me|is it me or them",
  "http-headers":
    "http|curl|headers|http headers|http header check|status code|http status|response headers|cache control|ttfb|cors|website headers|server header|web server|website cached|site cached|what server does a website use",
  "security-headers":
    "csp|hsts|content security policy|security headers|x-frame-options|clickjacking|securityheaders.com|cors policy|is my website secure|website security",
  "redirect-checker":
    "redirect|301|302|url redirect|unshorten|unshorten url|expand short url|bitly|where does this link go|link checker|safe links decoder|check url|url check|url scan|scam link|suspicious link|is this link safe|redirects|short link|tinyurl",
  "subnet-calculator":
    "subnet|subnetting|subnet calculator|ipcalc|sipcalc|cidr|cidr calculator|ip calculator|broadcast address|network address|how many hosts|hosts in a /24|usable hosts|ipv6 subnet|first ip|last ip|first and last ip",
  "cidr-workbench":
    "aggregate cidr|merge cidr|summarize routes|route summarization|supernet|supernetting|cidr merge|range to cidr|ip range to cidr|exclude ip from cidr|compare ip lists|cidr overlap|merge subnets|combine subnets|cidr aggregator|ip in range|is ip in range|check if ip is in range|ip in subnet",
  "vlsm-planner": "vlsm|vlsm calculator|ip plan|address plan|split subnet|divide subnet|ipam",
  "ip-converter":
    "ip to decimal|ip to binary|ip to hex|decimal to ip|binary to ip|hex to ip|ip to integer|ip to number|int to ip|octal ip|ip to octal|ipv6 to binary|ipv6 to decimal|ipv4 mapped ipv6|ssrf ip formats|obfuscated ip",
  "ip-enumerator":
    "list ips|ip range|cidr to ip list|expand cidr|list all ips in subnet|ip list|ip range generator|wildcard range|powershell ip list|cidr to list|list of ips|ip address generator",
  "ipv6-tools":
    "ipv6|ipv6 calculator|eui-64|compress ipv6|expand ipv6|link local|solicited node|ula generator|private ipv6|decode ipv6|teredo|6to4|ipv6 subnet plan|ipv6 subnetting|shorten ipv6|ipv6 to mac",
  "conflict-checker":
    "duplicate ip|ip conflict|arp table|arp|address conflict|same ip|ip already in use|ip address already in use",
  "random-generator":
    "random ip|random mac|uuid|guid|uuid generator|random mac address|uuid v4|uuid v7|random port|random port number|mac address generator|generate mac address",
  "mac-formatter": "mac format|format mac address|convert mac address|cisco mac format",
  "subnet-mask-converter":
    "wildcard mask|wildcard|inverse mask|netmask|subnet mask|mask to cidr|cidr to netmask|prefix to mask",
  "mtu-calculator":
    "mtu|mss|jumbo frames|vxlan overhead|ipsec overhead|gre overhead|wireguard mtu|fragmentation|mss clamp|mss clamping|path mtu|pppoe mtu|tunnel mtu|packet size",
  "bandwidth-calculator":
    "transfer time|download time|how long to download|file transfer calculator|bandwidth calculator|how long to copy|backup window|upload time",
  "cable-calculator":
    "fiber loss|fibre loss|optical budget|link budget|attenuation|cat6|cat6a|cable length|db loss",
  "vlan-manager": "vlan|vlans|trunk|trunk port|802.1q|switch config|vlan planner",
  "routing-tools":
    "routing|ospf|ospf cost|eigrp|bgp|static route|route config|default route|routing table|route table lookup|route lookup|longest prefix match|lpm|show ip route|which route wins|best route|next hop|which route is used|convert route|cisco route",
  "acl-generator":
    "acl|access list|cisco acl|firewall rules|iptables|access control list|block ip|block traffic|deny traffic|allow traffic",
  "wireless-tools":
    "wifi|wi-fi|wireless|wifi channel|channel planning|5ghz|6ghz|2.4ghz|dbm|fspl|ssid|signal strength|rssi|wifi standards|802.11|wifi range",
  "wifi-qr": "wifi qr|wifi qr code|qr|qr code|share wifi password",
  "data-unit-converter":
    "mb to gb|gb to mb|bytes|mbps to mb/s|megabits to megabytes|gib|kib|tb to tib|gb to gib|mbit to mbyte|megabits",
  "uptime-calculator":
    "uptime|sla|sla calculator|nines|99.9|five nines|downtime calculator|error budget|composite sla|combined sla|availability calculator",
  "network-calculator":
    "tcp throughput|bdp|bandwidth delay product|tcp window|throughput calculator|latency distance|why is my 10g slow|slow transfer|mathis|long fat network|window scaling|slow file transfer",
  "dhcp-options": "dhcp|dhcp option|option 43|option 82|option 121|option 150|option 66",
  "dns-record-builder":
    "spf generator|dmarc generator|dkim generator|create spf record|create dmarc record|caa generator|tlsa generator|srv record|make spf record|make dkim record|make dmarc record",
  "reference-hub":
    "cheat sheet|cheatsheet|reference|http status codes|status codes|dscp|ethertype|nxdomain|servfail|dns response codes|tcp flags|osi|osi model|bgp community|bgp communities|administrative distance|admin distance|qos|tos|http codes|error codes|network cheat sheet",
  "oui-lookup":
    "mac lookup|mac address lookup|mac vendor|oui|vendor lookup|manufacturer|who made this device|mac address|unknown device|who makes this device",
  "port-reference":
    "port list|port numbers|common ports|well known ports|tcp ports|udp ports|what port is|port number|ssh|ftp|sftp|rdp|smb|snmp|ldap|imap|pop3|mysql|postgres|port lookup|ports|list of ports|remote desktop",
  "cidr-reference":
    "cidr table|cidr chart|subnet cheat sheet|subnet table|subnet chart|private ip ranges|rfc1918|private ip|ip classes|class a network|class b network|class c network",
  "protocol-reference":
    "protocol numbers|ip protocol|icmp types|icmp codes|header diagram|tcp header|ip header|ipv4 header|packet header|wireshark filter|frame format|ethernet frame|packet format",
  "ipv6-reference":
    "ipv6 prefixes|ipv6 address types|ipv6 cheat sheet|ipv6 multicast|ipv6 address ranges|ipv6 ranges|fe80|fe80::/10|multicast addresses",
  "user-agent-parser":
    "user agent|what is my user agent|ua parser|my browser|what os am i using|which browser am i using",
  "hash-generator":
    "hash|md5|sha1|sha256|sha512|checksum|hash file|file checksum|sha3|crc32|hmac|verify checksum|checksum file|md5sum|sha256sum|certutil hashfile|get-filehash|compare hashes|compare files|hash text",
  "password-generator":
    "password|passphrase|random password|strong password|pin generator|strong passphrase|wpa key|wifi key|wifi password generator|psk|diceware|wpa2 key",
  "base64-encoder":
    "base64|base64 decode|base64 encode|b64|atob|base32|base58|hex decode|hex to text|text to hex|data url",
  "url-encoder":
    "url encode|url decode|percent encoding|urldecode|query string|url parser|unicode domain|idn converter",
  "json-formatter":
    "json|json validator|pretty print json|json beautifier|json viewer|format json|json repair|fix json|jsonpath|yaml|json to yaml|yaml to json|csv to json|json to csv",
  "jwt-decoder": "jwt|jwt.io|decode jwt|token|bearer token",
  "timestamp-converter":
    "timestamp|epoch|unix time|epoch converter|unix timestamp|time converter|date to epoch|filetime|ldap timestamp|snowflake|objectid|time zone converter|utc|gmt|utc to est|time zones",
  "cron-parser": "cron|crontab|crontab guru|cron generator|cron schedule",
  "regex-tester": "regex|regexp|regular expression|regex101|email regex",
  "color-converter":
    "color|colour|hex color|hex to rgb|rgb to hex|contrast checker|color picker|readable text",
  "lorem-generator":
    "lorem|lorem ipsum|placeholder text|dummy text|test data generator|sample data",
  "certificate-decoder":
    "csr|csr decoder|decode certificate|pem|pem decoder|x509|x.509|cert decoder|p12|der|private key|pfx|pkcs12|cer|crt|jks|ssh key",
  "packet-decoder":
    "packet|pcap|wireshark|hex dump|decode packet|packet analyzer|tcpdump|hpd|hex packet decoder",
}

const listed = (words: string) => new Set(words.split(" "))

// words that only ask, so "check hsts" is "hsts"
const ASKING = listed(
  "a am an and are be can check checker checking do does find finder for free from get how i if in is it list look lookup many me much my of on online or show someone something test tester the there this to too tool tools use uses using view viewer was what whats when where which who why will with work working your"
)

// words that name a job many tools do: "dmarc generator" is not "dmarc"
const JOBS = listed(
  "calc calculator convert converter decode decoder encode encoder generate generator make maker parser analyzer analyser scanner"
)

// both help a match but never rule one out
const isSoft = (word: string) => ASKING.has(word) || JOBS.has(word)

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/['\u2019]/g, "")
    .split(/[^a-z0-9.]+/)
    .map((word) => word.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean)

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "")

interface Entry {
  tool: ToolDefinition
  // whole phrases without spaces, so "port scan" and "portscan" are one query
  names: string[]
  aliases: string[]
  keywords: string[]
  nameWords: string[]
  otherWords: string[]
  prose: string[]
}

interface Index {
  entries: Entry[]
  vocabulary: Set<string>
}

const unique = (words: string[]) => [...new Set(words)]

// what is left of "how do i install the app" once the words that only ask are gone
export function askedWords(query: string): string[] {
  const words = unique(wordsOf(query))
  const asked = words.filter((word) => !ASKING.has(word))
  return asked.length > 0 ? asked : words
}

export function startsEvery(text: string, words: string[]): boolean {
  const names = wordsOf(text)
  return words.every((word) => names.some((name) => name.startsWith(word)))
}

// false when a tool came up for part of the words, a typo or its description
export const isNamedBy = (tool: ToolDefinition, words: string[]) =>
  startsEvery([tool.title, tool.label, TOOL_ALIASES[tool.slug], ...tool.keywords].join(" "), words)

function build(tools: readonly ToolDefinition[]): Index {
  const entries = tools.map((tool): Entry => {
    const names = [tool.slug, tool.label, tool.title]
    const aliases = (TOOL_ALIASES[tool.slug] ?? "").split("|").filter(Boolean)
    return {
      tool,
      names: unique(names.map(squash)),
      aliases: aliases.map(squash),
      keywords: tool.keywords.map(squash),
      nameWords: unique(names.flatMap(wordsOf)),
      otherWords: unique([...aliases, ...tool.keywords].flatMap(wordsOf)),
      prose: unique([tool.description, ...tool.features].flatMap(wordsOf)),
    }
  })
  return {
    entries,
    vocabulary: new Set(entries.flatMap((e) => [...e.nameWords, ...e.otherWords, ...e.prose])),
  }
}

const indexes = new WeakMap<readonly ToolDefinition[], Index>()

function indexFor(tools: readonly ToolDefinition[]): Index {
  let index = indexes.get(tools)
  if (!index) indexes.set(tools, (index = build(tools)))
  return index
}

function phraseScore(entry: Entry, phrase: string): number {
  if (entry.aliases.includes(phrase)) return 1000 - entry.aliases.indexOf(phrase)
  if (entry.names.includes(phrase)) return 960
  if (entry.keywords.includes(phrase)) return 800
  if (phrase.length < 2) return 0
  if (entry.names.some((name) => name.startsWith(phrase))) return 700
  if (phrase.length < 3) return 0
  if (entry.aliases.some((alias) => alias.startsWith(phrase))) return 600
  if (entry.keywords.some((keyword) => keyword.startsWith(phrase))) return 500
  return 0
}

// a word in the name, the keywords or the start of one. prose alone is too weak to stand by itself
const STRONG = 28
const LOOSE_MAX = 5

// below this a single edit reaches too many words to mean anything
const FUZZY_MIN = 4

// optimal string alignment: a swapped pair counts once, so "subent" still reaches "subnet"
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let before: number[] = []
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + same)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        next[j] = Math.min(next[j], before[j - 2] + 1)
    }
    before = row
    row = next
  }
  return row[b.length]
}

const near = (word: string, options: string[]) => {
  const limit = word.length >= 8 ? 2 : 1
  return options.some((other) => other.length >= FUZZY_MIN && distance(word, other, limit) <= limit)
}

function wordScore(entry: Entry, word: string, known: boolean): number {
  if (entry.nameWords.includes(word)) return 60
  if (entry.otherWords.includes(word)) return 45
  // "ip" is a word of its own, so it must not reach "ipsum"; "dn" is the start of one
  const partial = word.length >= 3 || !known
  const starts = (other: string) => other.startsWith(word)
  if (partial && entry.nameWords.some(starts)) return 40
  if (partial && entry.otherWords.some(starts)) return 28
  if (entry.prose.includes(word)) return 18
  if (word.length >= 3 && entry.prose.some(starts)) return 10
  if (known || word.length < FUZZY_MIN) return 0
  if (near(word, entry.nameWords)) return 24
  if (near(word, entry.otherWords)) return 16
  return 0
}

export function rankTools(tools: readonly ToolDefinition[], query: string): ToolDefinition[] {
  const words = unique(wordsOf(query))
  const phrase = squash(query)
  const asked = squash(askedWords(query).join(""))
  if (words.length === 0) return []
  const { entries, vocabulary } = indexFor(tools)
  const firm = words.filter((word) => !isSoft(word))
  const needed = firm.length > 0 ? firm : words
  const found = entries.map((entry) =>
    needed.map((word) => wordScore(entry, word, vocabulary.has(word)))
  )

  const score = (entry: Entry, at: number): number => {
    const whole = phraseScore(entry, phrase)
    // engineers type "dns lookup" or "tls cert": every word has to land
    if (found[at].includes(0)) return whole
    const helping = words
      .filter((word) => isSoft(word) && !needed.includes(word))
      .filter((word) => entry.nameWords.includes(word) || entry.otherWords.includes(word)).length
    const parts = found[at].reduce((sum, points) => sum + points, 0)
    const named = Math.max(whole, phraseScore(entry, asked) * 0.9)
    return named + parts / needed.length + helping * 6 + (entry.tool.popular ? 3 : 0)
  }
  // "ping 8.8" and "cisco switch config": no tool has every word, so the ones with most of it
  const loose = (entry: Entry, at: number): number => {
    // a stray number or letter in a paste is not the name of anything
    const landed = needed
      .map((word, i) => ({ word, points: found[at][i] }))
      .filter(({ word, points }) => points >= STRONG && /[a-z].*[a-z]/.test(word))
    if (landed.length === 0) return 0
    const points = landed.reduce((sum, each) => sum + each.points, 0)
    const phrase = landed.map(({ word }) => word).join("")
    return landed.length * 100 + points + phraseScore(entry, phrase) / 20
  }

  const ranked = (points: (entry: Entry, at: number) => number) =>
    entries
      .map((entry, at) => ({ tool: entry.tool, score: points(entry, at) }))
      .filter((result) => result.score > 0)
      .sort((a, b) => b.score - a.score || a.tool.label.localeCompare(b.tool.label))
      .map((result) => result.tool)
  const exact = ranked(score)
  return exact.length > 0 || needed.length < 2 ? exact : ranked(loose).slice(0, LOOSE_MAX)
}
