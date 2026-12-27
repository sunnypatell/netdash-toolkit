import { parseTarget, targetText, type Target } from "@/lib/net/target"
import { portsNamed } from "@/lib/reference/service-ports"
import { isKnownName, withoutUser } from "./host"
import { open, peel, type InputSlug, type QuickAction, type QuickAnswer } from "./shared"

// "ping 1.1.1.1", "dig example.com mx", "is example.com down", "example.com ssl"
const INTENTS = new Map<string, InputSlug>(
  (
    [
      ["ping-traceroute", "ping ping6 traceroute traceroute6 tracert tracepath mtr trace latency"],
      ["dns-tools", "dig nslookup dns host drill doh records record resolve ptr rdns reverse"],
      ["dns-propagation", "propagation propagated"],
      [
        "whois-lookup",
        "whois rdap registrar owner owns registered expire expires expiry expiration",
      ],
      ["ssl-checker", "ssl tls cert certificate openssl"],
      ["http-headers", "headers header curl wget http https"],
      ["security-headers", "csp hsts securityheaders"],
      ["redirect-checker", "redirect redirects unshorten expand"],
      ["port-scanner", "port ports telnet nc ncat netcat nmap open"],
      ["email-diagnostics", "spf dkim dmarc mail email mta-sts bimi"],
      ["subdomain-finder", "subdomain subdomains"],
      [
        "blocklist-check",
        "blacklist blacklisted blocklist blocklisted rbl dnsbl spam reputation safe malicious scam",
      ],
      ["lookalike-domains", "lookalike lookalikes typosquat typosquatting dnstwist"],
      ["network-tester", "down up outage"],
      ["lookup", "geoip geo geolocate location located where asn info osint"],
      [
        "subnet-calculator",
        "subnet subnets subnetting netmask mask broadcast hosts usable ips addresses",
      ],
      ["vlsm-planner", "split divide vlsm"],
      ["ip-enumerator", "list enumerate"],
    ] as const
  ).flatMap(([slug, words]) => words.split(" ").map((word): [string, InputSlug] => [word, slug]))
)

const FILLER = new Set(
  "a about address all an and are at at can check connect did do does domain find for from gateway get has have how i in into ip is it its look lookup many me much my network not now of on online or please printer range right router run s_client scan server show site still test that the this to try up use uses using was website what what's when who whose why will with work working you".split(
    " "
  )
)

const TYPES = new Set(
  "a aaaa any caa cname dnskey ds https mx naptr ns ptr soa srv svcb tlsa txt".split(" ")
)

// true for a word that belongs to a question or a command line, so it is not the name of a product
export const isPlainWord = (word: string) => INTENTS.has(word) || FILLER.has(word)

const DNS_SLUG = "dns-tools"
const SCAN_SLUG = "port-scanner"
const ADDRESS_ONLY = ["subnet-calculator", "vlsm-planner", "ip-enumerator"]
const NAME_ONLY = ["subdomain-finder", "lookalike-domains", "dns-propagation"]
const NETWORK_WIDE = ["lookup", "whois-lookup"]

function takes(slug: string, target: Target): boolean {
  if (target.kind === "domain") return !ADDRESS_ONLY.includes(slug)
  if (target.kind === "asn") return NETWORK_WIDE.includes(slug)
  if (target.kind === "prefix") return [...NETWORK_WIDE, ...ADDRESS_ONLY].includes(slug)
  return !NAME_ONLY.includes(slug) && slug !== "vlsm-planner" && slug !== "ip-enumerator"
}

interface Command {
  // the word that names the host, address or network, as typed
  subject: string
  // null when nothing around it says what to do
  action: QuickAction | null
}

const WORDS_MAX = 14
// past this it is a log line or a sentence about something else
const STRANGE_MAX = 2

export function readCommand(text: string): Command | null {
  const words = text.split(/\s+/)
  if (words.length < 2 || words.length > WORDS_MAX) return null
  // its quoted headers matter too, so the headers tool reads the whole line
  if (/^\$?\s*curl\s.*["']/i.test(text)) return null
  let target: Target | null = null
  let subject = ""
  let slug: InputSlug | null = null
  let type: string | null = null
  const ports: string[] = []
  let usual: number[] = []
  // "how many hosts in a /26"
  let size: string | null = null
  let strange = 0
  for (const raw of words) {
    const option = /^-(?:q|type|querytype)=(\w+)$/i.exec(raw)
    if (option && TYPES.has(option[1].toLowerCase())) type = option[1].toUpperCase()
    const bare = peel(raw)
    const word = bare.toLowerCase()
    if (/^\/\d{1,2}$/.test(bare)) size = bare
    if (!word || /^[-+@/#]/.test(raw)) continue
    const read = /[.:@]|^as\d/.test(word) ? parseTarget(bare) : null
    if (read && (read.kind !== "domain" || isKnownName(read.host))) {
      if (target) {
        // nslookup takes the server to ask as a second name
        if (slug === DNS_SLUG || targetText(read) === targetText(target)) continue
        return null
      }
      target = read
      subject = bare
    } else if (INTENTS.has(word)) slug ??= INTENTS.get(word)!
    else if (TYPES.has(word)) {
      // "a" is a word first and a record type second
      if (word !== "a" || slug === DNS_SLUG) type = word.toUpperCase()
    } else if (FILLER.has(word)) continue
    else if (/^\d{1,5}(?:[-,]\d{1,5})*$/.test(word)) ports.push(word)
    else if (portsNamed(word).length > 0) {
      slug ??= SCAN_SLUG
      usual = portsNamed(word).slice(0, 5)
    }
    // no tool here takes a range beside its target, and leaving it out would be half an answer
    else if (/^\d+(?:\.\d+){3}[-\u2013]\d/.test(word)) return null
    else strange++
  }
  if (strange > STRANGE_MAX) return null
  if (!target) return size && strange === 0 ? { subject: size, action: null } : null
  if (type && !slug) slug = DNS_SLUG
  // "example.com 443"
  if (ports.length > 0 && !slug && strange === 0) slug = SCAN_SLUG
  if (target.kind !== "domain" && slug === "email-diagnostics") slug = "blocklist-check"
  // someone@example.com asks about the mailbox, unless it is a login such as ssh root@example.com
  const mailbox = /^[^/:]+@/.test(subject) && (!slug || slug === "email-diagnostics")
  if (!mailbox) subject = withoutUser(subject)
  if (!slug || !takes(slug, target)) return { subject, action: null }

  const params: Record<string, string> = {}
  if (slug === DNS_SLUG && type) params.type = type
  const wanted = ports.length > 0 ? ports : usual
  if (slug === SCAN_SLUG && wanted.length > 0) params.ports = wanted.join(",")
  const whole = /headers|redirect/.test(slug) || (slug === "ssl-checker" && subject.includes(":"))
  return {
    subject,
    action: open(slug, whole ? subject : targetText(target), { params }),
  }
}

// the command's own tool leads, then whatever else fits its target
export function withCommand(answer: QuickAnswer, action: QuickAction): QuickAnswer {
  // a mask is no address, so "subnet mask 255.255.255.0" keeps its own actions
  if (answer.kind === "mask") return answer
  const others = answer.actions.filter((other) => other.slug !== action.slug)
  const more = (answer.more ?? []).filter((other) => other.slug !== action.slug)
  return {
    ...answer,
    actions: [action, ...others.slice(0, 2)],
    more: [...others.slice(2), ...more],
  }
}
