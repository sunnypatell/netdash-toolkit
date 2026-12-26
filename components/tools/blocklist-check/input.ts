import { registrableDomain } from "@/lib/net/rdap/registrable"
import { specialUse } from "@/lib/net/special-use"
import { nonPublicReason, parseTarget, refang } from "@/lib/net/target"

export type Asked =
  | { kind: "ip"; value: string }
  // lists hold the registered name, but the website is where the whole host points
  | { kind: "domain"; value: string; host: string }

export type Reading = { ok: true; asked: Asked } | { ok: false; error: string }

const wrong = (error: string): Reading => ({ ok: false, error })

// ::ffff:192.0.2.1 is how mail logs write an ipv4 sender
const plainIp = (ip: string) => /^::ffff:([\d.]+)$/i.exec(ip)?.[1] ?? ip

function readAddress(ip: string): Reading {
  const reason = nonPublicReason(ip)
  return reason
    ? wrong(
        `${ip} is not a public address (${reason}). Blocklists only hold public ones, so enter the address the internet sees.`
      )
    : { ok: true, asked: { kind: "ip", value: ip } }
}

function readDomain(host: string): Reading {
  const tld = host.slice(host.lastIndexOf(".") + 1)
  const special = specialUse(tld)
  if (special) return wrong(`.${tld} is ${special}. Blocklists only hold names from public DNS.`)
  const registrable = registrableDomain(host)
  const value = host === `www.${registrable}` ? registrable : host
  return { ok: true, asked: { kind: "domain", value, host } }
}

function addressesIn(text: string): string[] {
  const found = new Set<string>()
  const words = refang(text)
    .replace(/(?:\d{1,3}\.){3}\d{1,3}\/\d+/g, " ")
    .split(/[\s[\](){}<>"'=,;?/&]+/)
  for (const word of words) {
    const target = parseTarget(word.replace(/^ipv6:/i, "").replace(/[.:]+$/, ""))
    if (target?.kind === "ip") found.add(plainIp(target.ip))
  }
  return [...found]
}

// an address or a domain, or a bounce or log line with one address in it
export function readInput(text: string): Reading {
  const target = parseTarget(text)
  if (target?.kind === "ip") return readAddress(plainIp(target.ip))
  if (target?.kind === "domain") return readDomain(target.host)
  if (target?.kind === "prefix") {
    const [ip, length] = target.prefix.split("/")
    return length === (target.version === 4 ? "32" : "128")
      ? readAddress(ip)
      : wrong(`Blocklists are asked about one address at a time. Enter one from ${target.prefix}.`)
  }
  const all = addressesIn(text)
  const open = all.filter((ip) => nonPublicReason(ip) === null)
  if (open.length > 1) {
    return wrong(
      `That text holds ${open.length} public addresses. Enter one of them, such as ${open[0]}.`
    )
  }
  const only = open[0] ?? all[0]
  return only
    ? readAddress(only)
    : wrong("Enter an IP address or a domain, such as 8.8.8.8 or example.com.")
}
