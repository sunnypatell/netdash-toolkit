import { registrableDomain } from "@/lib/net/rdap/registrable"
import { unicodeHost } from "@/lib/punycode"
import { TLDS } from "@/lib/tlds"

// domain comparisons for mail: who runs a host, and whether a name imitates another

// one customer per name below these, so two of them are strangers to each other
const CUSTOMER_ZONES =
  "onmicrosoft.com gappssmtp.com myshopify.com github.io herokuapp.com web.app firebaseapp.com workers.dev pages.dev vercel.app netlify.app azurewebsites.net run.app blogspot.com wixsite.com weebly.com".split(
    " "
  )

export function orgDomain(host: string): string {
  if (/^[\d.]+$/.test(host) || host.includes(":")) return host
  const name = host.toLowerCase().replace(/\.$/, "")
  const zone = CUSTOMER_ZONES.find((suffix) => name.endsWith(`.${suffix}`))
  if (!zone) return registrableDomain(name)
  const customer = name.slice(0, -zone.length - 1)
  return `${customer.slice(customer.lastIndexOf(".") + 1)}.${zone}`
}

const OPERATORS: Record<string, string> = Object.fromEntries(
  Object.entries({
    Google: "google.com gmail.com googlemail.com 1e100.net",
    Microsoft: "outlook.com office365.com exchangelabs.com microsoft.com hotmail.com live.com",
    Amazon: "amazonses.com amazonaws.com",
    Proofpoint: "pphosted.com ppops.net ppe-hosted.com proofpoint.com pps.filterd pps.reinject",
    Mimecast: "mimecast.com mimecast.co.za mimecast-offshore.com",
    Yahoo: "yahoo.com yahoodns.net aol.com",
    Apple: "icloud.com me.com apple.com",
    Barracuda: "barracudanetworks.com",
    "Cisco Secure Email": "iphmx.com",
    "Symantec Email Security": "messagelabs.com",
    Sophos: "sophos.com",
    Forcepoint: "mailcontrol.com",
    Hornetsecurity: "hornetsecurity.com antispameurope.com",
    "Trend Micro": "trendmicro.com trendmicro.eu",
    SpamExperts: "antispamcloud.com",
  }).flatMap(([operator, names]) => names.split(" ").map((name) => [name, operator]))
)

export function operatorOf(host: string): string | null {
  // google numbers its internal hosts out of the 6to4 block of 10.0.0.0/8
  if (/^2002:a[0-9a-f]{2}:/i.test(host)) return "Google"
  return OPERATORS[orgDomain(host)] ?? null
}

const MAILBOX_PROVIDERS = new Set(["Google", "Microsoft", "Amazon", "Yahoo", "Apple"])

export const isMailboxProvider = (operator: string) => MAILBOX_PROVIDERS.has(operator)

// a filtering service in front of someone's mail server, theirs or yours
export function filterOperator(host: string): string | null {
  const operator = operatorOf(host)
  return operator && !isMailboxProvider(operator) ? operator : null
}

const FREE_MAIL = new Set(
  "gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com yahoo.co.uk aol.com icloud.com me.com proton.me protonmail.com gmx.com gmx.de gmx.net web.de mail.ru yandex.ru yandex.com zoho.com mail.com tutanota.com qq.com 163.com".split(
    " "
  )
)

export const isFreeMail = (domain: string) => FREE_MAIL.has(domain.toLowerCase())

export function sameOrg(a: string, b: string): boolean {
  if (orgDomain(a) === orgDomain(b)) return true
  const operator = operatorOf(a)
  return operator !== null && operator === operatorOf(b)
}

const LOOKS_LIKE: Record<string, string> = {
  а: "a",
  ɑ: "a",
  α: "a",
  в: "b",
  с: "c",
  ϲ: "c",
  ԁ: "d",
  е: "e",
  ε: "e",
  һ: "h",
  і: "l",
  ı: "l",
  ι: "l",
  ӏ: "l",
  ј: "j",
  к: "k",
  κ: "k",
  м: "m",
  п: "n",
  η: "n",
  о: "o",
  ο: "o",
  р: "p",
  ρ: "p",
  ѕ: "s",
  т: "t",
  τ: "t",
  υ: "u",
  ս: "u",
  ν: "v",
  ѡ: "w",
  х: "x",
  χ: "x",
  у: "y",
  γ: "y",
  ᴢ: "z",
  "0": "o",
  "1": "l",
  "3": "e",
  "5": "s",
  "8": "b",
  i: "l",
  "|": "l",
}

// what the eye sees: accents dropped, 0 as o, rn as m
export function skeleton(name: string): string {
  const plain = [...name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")]
  return plain
    .map((char) => LOOKS_LIKE[char] ?? char)
    .join("")
    .replaceAll("rn", "m")
    .replaceAll("vv", "w")
}

const IMITATED = `
  paypal.com microsoft.com office.com office365.com outlook.com google.com gmail.com apple.com
  icloud.com amazon.com netflix.com facebook.com instagram.com linkedin.com whatsapp.com
  docusign.com docusign.net dropbox.com adobe.com github.com yahoo.com ebay.com dhl.com fedex.com
  usps.com chase.com wellsfargo.com bankofamerica.com citibank.com hsbc.com barclays.co.uk
  santander.com americanexpress.com coinbase.com binance.com kraken.com stripe.com intuit.com
  salesforce.com zoom.us slack.com okta.com
`
  .trim()
  .split(/\s+/)

// brands whose name is not also a person or an everyday word
const BRANDS =
  "Amazon|American Express|Bank of America|Barclays|Binance|Coinbase|DHL|DocuSign|Dropbox|eBay|Facebook|FedEx|HSBC|Instagram|LinkedIn|McAfee|MetaMask|Microsoft|Netflix|PayPal|Santander|Spotify|USPS|Wells Fargo|WhatsApp".split(
    "|"
  )

// a brand in the sender's name that the sender's domain has nothing to do with
export function brandIn(name: string, domain: string): string | null {
  // exchange signs its own bounces this way, from the reader's domain
  const plain = name.normalize("NFKD").replace(/^Microsoft Outlook$/, "")
  const owner = orgDomain(domain).replace(/[^a-z]/g, "")
  const found = BRANDS.find(
    (brand) =>
      new RegExp(`(?<!\\p{L})${brand}(?!\\p{L})`, "iu").test(plain) &&
      !owner.includes(brand.toLowerCase().replaceAll(" ", ""))
  )
  return found ?? null
}

// false for names like "localhost" or "server.local", which no dns check can say anything about
export function isPublicName(domain: string): boolean {
  const ending = domain.slice(domain.lastIndexOf(".") + 1)
  return domain.includes(".") && ending !== "arpa" && TLDS.has(ending)
}

function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let at = 0
  while (at < a.length && a[at] === b[at]) at++
  if (a.length === b.length) {
    const swapped = a[at] === b[at + 1] && a[at + 1] === b[at]
    return a.slice(at + 1) === b.slice(at + 1) || (swapped && a.slice(at + 2) === b.slice(at + 2))
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return short.slice(at) === long.slice(at + 1)
}

export interface Imitation {
  of: string
  how: string
}

// own: the domains of the people the message was sent to, the names worth imitating most
export function imitationOf(domain: string, own: readonly string[]): Imitation | null {
  const org = orgDomain(domain)
  const label = unicodeHost(org).split(".")[0]
  const known = [...own.map(orgDomain), ...IMITATED]
  if (known.includes(org)) return null
  for (const real of known) {
    const name = real.split(".")[0]
    if (name.length < 3) continue
    if (label === name) {
      if (own.map(orgDomain).includes(real)) return { of: real, how: "same name, different ending" }
      continue
    }
    if (skeleton(label) === skeleton(name)) return { of: real, how: "looks the same at a glance" }
    if (name.length >= 6 && oneEditApart(label, name)) {
      return { of: real, how: "one character different" }
    }
    if (name.length >= 5 && label.split("-").includes(name)) {
      return { of: real, how: "uses the name with extra words" }
    }
    if (`.${domain}`.includes(`.${real}.`)) {
      return { of: real, how: "puts the real name in front of another domain" }
    }
  }
  return null
}
