export interface RegexPreset {
  label: string
  pattern: string
  flags: string
  sample: string
}

const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`
const V4 = String.raw`(?:${OCTET}\.){3}${OCTET}`
const H = "[0-9a-f]{1,4}"
const PAIR = String.raw`\([^\s"'<>()]*\)`
// every place the :: can fall, then the same with a dotted quad at the end
const V6 = [
  `(?:${H}:){7}${H}`,
  `(?:${H}:){1,7}:`,
  `(?:${H}:){1,6}:${H}`,
  ...[2, 3, 4, 5].map((n) => `(?:${H}:){1,${7 - n}}(?::${H}){1,${n}}`),
  `${H}:(?::${H}){1,6}`,
  `:(?::${H}){1,7}`,
  `(?:${[
    `(?:${H}:){6}`,
    `(?:${H}:){1,5}:`,
    ...[1, 2, 3, 4].map((n) => `(?:${H}:){1,${5 - n}}(?::${H}){1,${n}}:`),
    `:(?::${H}){0,5}:`,
  ].join("|")})${V4}`,
  "::",
].join("|")

export const REGEX_PRESETS: readonly RegexPreset[] = [
  {
    label: "IPv4 address",
    // not part of a longer dotted number, but a full stop may follow
    pattern: String.raw`(?<![\d.])${V4}(?!\.?\d)`,
    flags: "g",
    sample:
      "Failed login from 203.0.113.24 to 10.0.0.5.\nNot addresses: 999.1.1.1, 10.0.0, 1.2.3.4.5, 01.2.3.4",
  },
  {
    label: "IPv4 network (CIDR)",
    pattern: String.raw`(?<![\d.])(?<network>${V4})\/(?<prefix>3[0-2]|[12]?\d)(?!\d)`,
    flags: "g",
    sample: "permit 10.0.0.0/8\npermit 192.0.2.0/24\nNot networks: 10.0.0.0/33, 10.0.0/24",
  },
  {
    label: "IPv6 address",
    // a full stop may follow, or a colon and a space, as in "from ::1: icmp_seq=1"
    pattern: String.raw`(?<![\w:.])(?:${V6})(?!\w|:\S|\.\w)`,
    flags: "gi",
    sample:
      "2001:db8::1 answered fe80::1\n::1 and ::ffff:192.0.2.1 are local\n2001:0db8:0000:0000:0000:ff00:0042:8329\nNot addresses: 12:34:56, 2001:db8::1::2, 00:0c:29:11:22:33",
  },
  {
    label: "MAC address",
    pattern: String.raw`\b(?:[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})\b`,
    flags: "gi",
    sample:
      "00:00:5E:00:53:01 on Gi1/0/1\n00-00-5e-00-53-02 on Gi1/0/2\n0000.5e00.5303 on Gi1/0/3\nNot one: 00:00-5E:00:53:01",
  },
  {
    label: "Host name",
    pattern: String.raw`\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:xn--[a-z0-9-]{2,59}|[a-z]{2,63})\b`,
    flags: "gi",
    sample:
      "mail.example.com MX 10\nxn--bcher-kva.example resolves\nNot names: localhost, 192.0.2.1, -bad-.x",
  },
  {
    label: "URL",
    // a closing bracket is part of the address when the opening one is: /wiki/Bridge_(networking)
    pattern: String.raw`\bhttps?:\/\/(?:${PAIR}|[^\s"'<>()])*(?:${PAIR}|[^\s"'<>.,;:!?()\]])`,
    flags: "gi",
    sample:
      'See https://example.com/a?b=1&c=2#d, or <a href="http://192.0.2.10:8080/">this</a>.\n(https://example.org/path)',
  },
  {
    label: "Email address",
    pattern: String.raw`[\w.%+-]+@(?:[a-z0-9-]+\.)+(?:xn--[a-z0-9-]{2,59}|[a-z]{2,63})\b`,
    flags: "gi",
    sample: "Write to abuse@example.com or noc+tickets@mail.example.net.",
  },
  {
    label: "Web server access log",
    pattern: String.raw`^(?<ip>\S+) \S+ (?<user>\S+) \[(?<time>[^\]]+)\] "(?<method>[A-Z]+) (?<path>\S+)[^"]*" (?<status>\d{3}) (?<bytes>\d+|-)`,
    flags: "gm",
    sample:
      '192.0.2.10 - - [14/Nov/2023:22:13:20 +0000] "GET /index.html HTTP/1.1" 200 5124 "-" "curl/8.4.0"\n198.51.100.7 - admin [14/Nov/2023:22:13:21 +0000] "POST /login HTTP/1.1" 401 312 "-" "Mozilla/5.0"',
  },
  {
    label: "SSH failed login",
    pattern: String.raw`Failed password for (?:invalid user )?(?<user>\S+) from (?<ip>\S+) port (?<port>\d+)`,
    flags: "g",
    sample:
      "Nov 14 22:13:20 bastion sshd[811]: Failed password for invalid user oracle from 203.0.113.9 port 51122 ssh2\nNov 14 22:13:24 bastion sshd[811]: Failed password for root from 203.0.113.9 port 51130 ssh2\nNov 14 22:14:02 bastion sshd[815]: Accepted publickey for ops from 192.0.2.4 port 40022 ssh2",
  },
  {
    label: "Linux firewall log",
    pattern: String.raw`IN=(?<in>\S*) OUT=(?<out>\S*).*?SRC=(?<src>\S+) DST=(?<dst>\S+).*?PROTO=(?<proto>\S+)(?: SPT=(?<sport>\d+) DPT=(?<dport>\d+))?`,
    flags: "g",
    sample:
      "[UFW BLOCK] IN=eth0 OUT= MAC=00:00:5e:00:53:01 SRC=203.0.113.9 DST=192.0.2.5 LEN=40 TTL=242 ID=54321 PROTO=TCP SPT=44321 DPT=3389 WINDOW=1024\n[UFW BLOCK] IN=eth0 OUT= MAC=00:00:5e:00:53:01 SRC=198.51.100.7 DST=192.0.2.5 LEN=84 TTL=50 ID=1 PROTO=ICMP TYPE=8 CODE=0",
  },
  {
    label: "Cisco ASA deny",
    pattern: String.raw`%ASA-(?<level>\d)-(?<id>\d{6}): Deny (?<proto>\w+) src (?<srcif>[^:\s]+):(?<src>[^/\s]+)(?:\/(?<sport>\d+))? dst (?<dstif>[^:\s]+):(?<dst>[^/\s]+)(?:\/(?<dport>\d+))?`,
    flags: "g",
    sample:
      '%ASA-4-106023: Deny tcp src outside:203.0.113.9/51122 dst dmz:192.0.2.5/3389 by access-group "outside_in"\n%ASA-4-106023: Deny icmp src outside:198.51.100.7 dst inside:192.0.2.9 (type 8, code 0) by access-group "outside_in"',
  },
  {
    label: "ISO 8601 time",
    pattern: String.raw`\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?`,
    flags: "g",
    sample: "start=2026-01-05T09:00:00Z end=2026-01-05 09:30:12.250+01:00 bad=2026-13-05T09:00",
  },
  {
    label: "A pattern that runs away",
    pattern: "^(a+)+$",
    flags: "g",
    sample: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!",
  },
]
