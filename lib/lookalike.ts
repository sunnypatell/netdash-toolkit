import { registrableDomain } from "@/lib/net/rdap/registrable"
import { specialUse } from "@/lib/net/special-use"
import { asciiHost, decodeLabel } from "@/lib/punycode"

// every name a person could mistake for a domain: typing slips, look-alike letters, added words

export type Trick =
  | "homoglyph"
  | "idn"
  | "transposition"
  | "repetition"
  | "omission"
  | "hyphenation"
  | "vowel"
  | "missing-dot"
  | "tld"
  | "replacement"
  | "insertion"
  | "addition"
  | "bitsquat"
  | "subdomain"
  | "word"

export const TRICK_LABEL: Record<Trick, string> = {
  homoglyph: "Look-alike letter",
  idn: "Accented or foreign letter",
  transposition: "Swapped letters",
  repetition: "Doubled letter",
  omission: "Missing letter",
  hyphenation: "Moved hyphen",
  vowel: "Different vowel",
  "missing-dot": "Missing dot",
  tld: "Other ending",
  replacement: "Neighbouring key",
  insertion: "Extra neighbouring key",
  addition: "Extra letter",
  bitsquat: "One bit off",
  subdomain: "Added dot",
  word: "Added word",
}

export interface Candidate {
  // what goes on the wire, punycode included
  domain: string
  // what the eye sees
  display: string
  // the name whose registration decides who controls this one
  registrable: string
  trick: Trick
  // 0 to 100, an estimate of how easily one is taken for the other
  similarity: number
}

export interface DomainParts {
  // in unicode when the domain is an idn
  name: string
  suffix: string
  registrable: string
  subdomain: string
}

export type DomainReading = { ok: true; parts: DomainParts } | { ok: false; error: string }

// hosts that hand out names under their own domain, where dns says nothing about who exists
const PLATFORMS = [
  "azurewebsites.net",
  "blogspot.com",
  "cloudfront.net",
  "firebaseapp.com",
  "github.io",
  "gitlab.io",
  "herokuapp.com",
  "myshopify.com",
  "netlify.app",
  "pages.dev",
  "vercel.app",
  "web.app",
  "wixsite.com",
  "workers.dev",
]

// ordinary domains whose owners sell names below them, which the registries know nothing about
const RESOLD =
  "br.com cn.com co.com com.de com.se de.com eu.com gb.net gr.com hu.net in.net jp.net jpn.com ru.com sa.com se.net uk.com uk.net us.com za.com".split(
    " "
  )

export function readDomain(host: string): DomainReading {
  const resold = RESOLD.find((zone) => host.endsWith(`.${zone}`))
  const registrable = resold
    ? `${host
        .slice(0, -resold.length - 1)
        .split(".")
        .pop()}.${resold}`
    : registrableDomain(host)
  const platform = PLATFORMS.find((name) => host.endsWith(`.${name}`))
  if (platform) {
    return {
      ok: false,
      error: `Names under ${platform} belong to that service, and DNS answers for all of them. Enter a domain of your own.`,
    }
  }
  const tld = registrable.slice(registrable.lastIndexOf(".") + 1)
  if (specialUse(tld)) {
    return {
      ok: false,
      error: `Nobody can register a name under .${tld}. It is ${specialUse(tld)}.`,
    }
  }
  if (!resold && registrableDomain(`x.${registrable}`) !== registrable) {
    return {
      ok: false,
      error: `${registrable} is an ending, not a name. Enter something like example.${registrable}.`,
    }
  }
  const dot = registrable.indexOf(".")
  return {
    ok: true,
    parts: {
      name: decodeLabel(registrable.slice(0, dot)),
      suffix: registrable.slice(dot + 1),
      registrable,
      subdomain: host === registrable ? "" : host.slice(0, -registrable.length - 1),
    },
  }
}

export const defang = (domain: string): string => domain.replaceAll(".", "[.]")

function toAscii(domain: string): string | null {
  const ascii = /[^\x20-\x7e]/.test(domain) ? asciiHost(domain) : domain
  const valid = ascii
    ?.split(".")
    .every((label) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(label) && !/^(?!xn).{2}--/.test(label))
  return ascii && valid && ascii.length <= 253 ? ascii : null
}

const ASCII_TWINS: Record<string, string[]> = {
  "0": ["o"],
  "1": ["l", "i"],
  "2": ["z"],
  "5": ["s"],
  "6": ["b", "g"],
  "8": ["b"],
  "9": ["g"],
  a: ["4"],
  b: ["8", "6"],
  c: ["e"],
  d: ["cl"],
  e: ["3", "c"],
  g: ["9", "q"],
  i: ["1", "l", "j"],
  k: ["lc"],
  l: ["1", "i"],
  m: ["rn", "nn"],
  n: ["m", "r"],
  o: ["0"],
  q: ["g", "9"],
  s: ["5"],
  t: ["7"],
  u: ["v"],
  v: ["u"],
  w: ["vv"],
  z: ["2"],
}

const PAIR_TWINS: [string, string][] = [
  ["rn", "m"],
  ["nn", "m"],
  ["cl", "d"],
  ["vv", "w"],
]

const LATIN_TWINS: Record<string, string> = {
  a: "àáâäåạą",
  b: "ḅ",
  c: "çćčċ",
  d: "ḍđď",
  e: "èéêëẹęė",
  g: "ġğģ",
  h: "ħḥ",
  i: "ìíîïịı",
  k: "ķḳ",
  l: "łļḷ",
  m: "ṃ",
  n: "ñńņṇ",
  o: "òóôöọøõ",
  r: "ŗṛř",
  s: "śšşṣ",
  t: "ţṭț",
  u: "ùúûüụų",
  v: "ṿ",
  w: "ŵẉ",
  y: "ýÿỵ",
  z: "žźżẓ",
}

const CYRILLIC_TWINS: Record<string, string> = {
  a: "а",
  c: "с",
  d: "ԁ",
  e: "е",
  h: "һ",
  i: "і",
  j: "ј",
  l: "ӏ",
  o: "о",
  p: "р",
  q: "ԛ",
  s: "ѕ",
  w: "ԝ",
  x: "х",
  y: "у",
}

// passable only when the whole word changes script
const CYRILLIC_LOOSE: Record<string, string> = {
  ...CYRILLIC_TWINS,
  b: "ь",
  k: "к",
  m: "м",
  n: "п",
  r: "г",
  t: "т",
}

const KEYS: Record<string, string> = {
  "1": "2q",
  "2": "13qw",
  "3": "24we",
  "4": "35er",
  "5": "46rt",
  "6": "57ty",
  "7": "68yu",
  "8": "79ui",
  "9": "80io",
  "0": "9op",
  q: "12wa",
  w: "23qeas",
  e: "34wrsd",
  r: "45etdf",
  t: "56ryfg",
  y: "67tugh",
  u: "78yihj",
  i: "89uojk",
  o: "90ipkl",
  p: "0ol",
  a: "qwsz",
  s: "weadzx",
  d: "ersfxc",
  f: "rtdgcv",
  g: "tyfhvb",
  h: "yugjbn",
  j: "uihknm",
  k: "iojlm",
  l: "opk",
  z: "asx",
  x: "sdzc",
  c: "dfxv",
  v: "fgcb",
  b: "ghvn",
  n: "hjbm",
  m: "jkn",
}

const WORDS =
  "account admin app auth billing careers cloud customer docs help hr invoice jobs login mail my official online pay payment portal refund secure security service shop signin sso status store support team update verify vpn wallet web webmail".split(
    " "
  )

const SUFFIXES =
  "com net org co io ai app dev info biz us uk co.uk ca com.au de fr nl eu es it ch at be se no pl ru cn com.cn in co.in jp co.jp kr com.br mx com.mx co.za tr com.tr me tv cc cm om ws to so xyz online site shop store top club live cloud tech support help email link click icu vip pro buzz cfd sbs bond cyou lol fun space website digital agency zip".split(
    " "
  )

// endings one slip away from .com, the ones people reach without noticing
const COM_SLIPS = new Set(["co", "cm", "om"])

const ALPHANUMERIC = [..."abcdefghijklmnopqrstuvwxyz0123456789"]
const VOWELS = [..."aeiou"]

type Add = (trick: Trick, name: string, cost: number) => void

// the least surprising explanation comes first, because the first one to claim a name keeps it
function rewrite(name: string, add: Add) {
  const chars = [...name]
  const at = (index: number, text: string, remove = 1) =>
    [...chars.slice(0, index), text, ...chars.slice(index + remove)].join("")

  chars.forEach((char, index) => {
    for (const twin of ASCII_TWINS[char] ?? []) add("homoglyph", at(index, twin), 0.3)
  })
  for (const [pair, twin] of PAIR_TWINS) {
    for (let index = name.indexOf(pair); index >= 0; index = name.indexOf(pair, index + 1)) {
      add("homoglyph", name.slice(0, index) + twin + name.slice(index + 2), 0.3)
    }
  }
  for (const char of new Set(chars)) {
    if (chars.filter((other) => other === char).length < 2) continue
    for (const twin of ASCII_TWINS[char] ?? []) add("homoglyph", name.replaceAll(char, twin), 0.5)
  }

  if (chars.every((char) => /[\d-]/.test(char) || CYRILLIC_LOOSE[char])) {
    add("idn", chars.map((char) => CYRILLIC_LOOSE[char] ?? char).join(""), 0.1)
  }
  chars.forEach((char, index) => {
    if (CYRILLIC_TWINS[char]) add("idn", at(index, CYRILLIC_TWINS[char]), 0.1)
    for (const twin of LATIN_TWINS[char] ?? "") add("idn", at(index, twin), 0.4)
  })

  chars.forEach((char, index) => {
    const next = chars[index + 1]
    if (next !== undefined && next !== char) add("transposition", at(index, next + char, 2), 0.6)
  })
  chars.forEach((char, index) => add("repetition", at(index, char + char), 0.6))
  chars.forEach((char, index) => add(char === "-" ? "hyphenation" : "omission", at(index, ""), 0.8))
  chars.forEach((char, index) => {
    if (index > 0 && char !== "-") add("hyphenation", at(index, `-${char}`), 0.7)
  })
  chars.forEach((char, index) => {
    if (!VOWELS.includes(char)) return
    for (const vowel of VOWELS) if (vowel !== char) add("vowel", at(index, vowel), 0.9)
  })
  chars.forEach((char, index) => {
    for (const key of KEYS[char] ?? "") add("replacement", at(index, key), 1)
  })
  for (const char of ALPHANUMERIC) add("addition", name + char, char === "s" ? 0.7 : 1)
  chars.forEach((char, index) => {
    for (const key of KEYS[char] ?? "") {
      add("insertion", at(index, key + char), 1)
      add("insertion", at(index, char + key), 1)
    }
  })
  chars.forEach((char, index) => {
    for (let bit = 1; bit < 128; bit <<= 1) {
      const flipped = String.fromCharCode(char.charCodeAt(0) ^ bit)
      if (/[a-z0-9-]/.test(flipped) && char.charCodeAt(0) < 128) {
        add("bitsquat", at(index, flipped), 1)
      }
    }
  })
  for (const word of WORDS) {
    const cost = 1.2 + word.length * 0.12
    for (const joined of [`${name}-${word}`, `${word}-${name}`]) add("word", joined, cost)
    for (const joined of [`${name}${word}`, `${word}${name}`]) add("word", joined, cost + 0.1)
  }
}

export function lookalikes({ name, suffix, registrable, subdomain }: DomainParts): Candidate[] {
  const found = new Map<string, Candidate>()
  const length = Math.max([...name].length, 5)

  const claim = (trick: Trick, label: string, ending: string, cost: number, owner?: string) => {
    const display = `${label}.${ending}`
    const domain = toAscii(display)
    if (!domain || domain === registrable || found.has(domain)) return
    // a letter that normalises back to ascii is the same name, not a twin
    if (trick === "idn" && !domain.includes("xn--")) return
    const decides = owner === undefined ? domain : toAscii(owner)
    if (!decides || decides === registrable) return
    found.set(domain, {
      domain,
      display,
      registrable: decides,
      trick,
      similarity: Math.round(100 * Math.max(0, 1 - cost / length)),
    })
  }

  const glued = [`www${name}`, `www-${name}`, `${name}${suffix.replaceAll(".", "")}`]
  if (subdomain) {
    const prefix = subdomain.replaceAll(".", "-")
    glued.push(`${subdomain.replaceAll(".", "")}${name}`, `${prefix}-${name}`)
  }
  for (const label of glued) claim("missing-dot", label, suffix, 0.9)
  const zone = suffix.indexOf(".")
  if (zone > 0) claim("missing-dot", name + suffix.slice(0, zone), suffix.slice(zone + 1), 0.4)

  for (const ending of SUFFIXES) {
    if (ending !== suffix) claim("tld", name, ending, COM_SLIPS.has(ending) ? 0.5 : 1)
  }

  rewrite(name, (trick, label, cost) => claim(trick, label, suffix, cost))

  const chars = [...name]
  for (let index = 1; index < chars.length; index++) {
    const rest = chars.slice(index).join("")
    claim(
      "subdomain",
      `${chars.slice(0, index).join("")}.${rest}`,
      suffix,
      1.2,
      `${rest}.${suffix}`
    )
  }

  return [...found.values()].sort((a, b) => b.similarity - a.similarity)
}

export interface Infrastructure {
  nameservers: string[]
  addresses: string[]
  mail: string[]
}

const under = (host: string, zone: string) => host === zone || host.endsWith(`.${zone}`)

const PARKING: Record<string, string> = {
  "above.com": "Above.com",
  "abovedomains.com": "Above.com",
  "afternic.com": "Afternic",
  "aftermarket.pl": "Aftermarket.pl",
  "atom.com": "Atom",
  "bodis.com": "Bodis",
  "buydomains.com": "BuyDomains",
  "cashparking.com": "GoDaddy CashParking",
  "dan.com": "Dan.com",
  "domainmarket.com": "DomainMarket",
  "fabulous.com": "Fabulous",
  "giantpanda.com": "GiantPanda",
  "hugedomains.com": "HugeDomains",
  "namebrightdns.com": "NameBright",
  "parkingcrew.net": "ParkingCrew",
  "parklogic.com": "ParkLogic",
  "rookdns.com": "Rook Media",
  "sedoparking.com": "Sedo",
  "smartname.com": "SmartName",
  "undeveloped.com": "Dan.com",
  "uniregistrymarket.link": "Uniregistry",
  "voodoo.com": "Voodoo",
  "ztomy.com": "Ztomy",
}

export function parkingOperator(nameservers: readonly string[]): string | null {
  const zone = Object.keys(PARKING).find((name) => nameservers.some((host) => under(host, name)))
  return zone ? PARKING[zone] : null
}

const BRAND_REGISTRARS: Record<string, string> = {
  "cscdns.net": "CSC",
  "comlaude.com": "Com Laude",
  "markmonitor.com": "MarkMonitor",
  "markmonitor.zone": "MarkMonitor",
}

// shared by thousands of unrelated customers; cloudflare and route 53 assign a set, so they are not here
const SHARED_DNS = [
  ...Object.keys(PARKING),
  ...(
    "123-reg.co.uk active24.cz afraid.org alidns.com anycast.me arubadns.net auroradns.eu azure-dns.com " +
    "azure-dns.info azure-dns.net azure-dns.org beget.com bluehost.com cafe24.com cloudns.net " +
    "crazydomains.com digitalocean.com dns-parking.com dns.ne.jp dnsimple.com dnsmadeeasy.com dnsowl.com " +
    "dnspod.net domaincontrol.com dondominio.com dreamhost.com dyna-ns.net dynect.net easydns.com ename.net " +
    "first-ns.de forpsi.net gabia.co.kr gandi.net gmoserver.jp googledomains.com he.net hetzner.com " +
    "hetzner.de hichina.com home.pl hostgator.com hosting.de hostnet.nl hostpoint.ch hover.com hyp.net " +
    "infomaniak.ch inmotionhosting.com inwx.de ispapi.net iwantmyname.com linode.com livedns.co.uk " +
    "locaweb.com.br loopia.se name-services.com name.com namecheaphosting.com namesilo.com nazwa.pl nic.ru " +
    "nsone.net onamae.com one.com orderbox-dns.com ovh.ca ovh.net pair.com porkbun.com reg.ru register.com " +
    "registrar-servers.com rzone.de second-ns.com simply.com siteground.net spaceship.net squarespacedns.com " +
    "stabletransit.com systemdns.com technorail.com timeweb.ru topdns.com transip.net transip.nl udag.de " +
    "ui-dns.biz ui-dns.com ui-dns.de ui-dns.org ultradns.biz ultradns.com ultradns.net ultradns.org " +
    "value-domain.com vercel-dns.com vultr.com web-hosting.com websupport.sk wedos.net whc.ca wixdns.net " +
    "wordpress.com worldnic.com xserver.jp yandex.net your-server.de zoneedit.com"
  ).split(" "),
]

// the same for mail hosts
const SHARED_MAIL = (
  "1and1.com above.com aliyun.com amazonaws.com antispameurope.com aruba.it beget.com dreamhost.com emailsrvr.com " +
  "forwardemail.net gandi.net google.com googlemail.com h-email.net hornetsecurity.com hostedemail.com " +
  "hostinger.com hostpoint.ch hover.com icloud.com improvmx.com infomaniak.ch ionos.co.uk ionos.com ionos.de " +
  "ionos.es ionos.fr ispgateway.de jellyfish.systems kundenserver.de loopia.se mail.ru mailchannels.net " +
  "mailgun.org mailspamprotection.com messagelabs.com messagingengine.com migadu.com mimecast.com " +
  "mx.cloudflare.net mxhichina.com mxrouting.net name.com one.com ovh.ca ovh.net porkbun.com ppe-hosted.com " +
  "privateemail.com protonmail.ch qq.com registrar-servers.com rzone.de secureserver.net sendgrid.net " +
  "spamexperts.com titan.email transip.email udag.de yandex.net zoho.com zoho.com.au zoho.eu zoho.in"
).split(" ")

// a host for one customer inside the provider's own domain: worth comparing, never proof by itself
const PER_CUSTOMER = ["ns.cloudflare.com", "mail.protection.outlook.com"]

const anyUnder = (host: string, zones: readonly string[]) => zones.some((zone) => under(host, zone))

function brandRegistrar(nameservers: readonly string[]): string | undefined {
  const zone = Object.keys(BRAND_REGISTRARS).find((name) =>
    nameservers.some((host) => under(host, name))
  )
  return zone && BRAND_REGISTRARS[zone]
}

export interface Relation {
  // enough evidence to say the same people probably hold both
  sameOwner: boolean
  reason: string
}

export function relationTo(
  brandDomain: string,
  brand: Infrastructure,
  found: Infrastructure
): Relation | null {
  const own = (reason: string): Relation => ({ sameOwner: true, reason })
  // google.com is a brand too, and half the world has its mail there
  const inside = (host: string, shared: readonly string[]) =>
    under(host, brandDomain) && !anyUnder(host, shared) && !anyUnder(host, PER_CUSTOMER)

  if (found.nameservers.some((host) => inside(host, SHARED_DNS))) {
    return own(`Its name servers are inside ${brandDomain}`)
  }
  if (found.mail.some((host) => inside(host, SHARED_MAIL))) {
    return own(`Its mail goes to servers inside ${brandDomain}`)
  }
  const sameServers =
    found.nameservers.length > 0 &&
    found.nameservers.length === brand.nameservers.length &&
    found.nameservers.every((host) => brand.nameservers.includes(host))
  const generic = found.nameservers.some((host) => anyUnder(host, SHARED_DNS))
  if (sameServers && !generic) return own(`It has the same name servers as ${brandDomain}`)
  const mail = found.mail.some((host) => brand.mail.includes(host) && !anyUnder(host, SHARED_MAIL))
  if (mail) return own(`It uses the same mail server as ${brandDomain}`)

  const registrar = brandRegistrar(found.nameservers)
  if (registrar && registrar === brandRegistrar(brand.nameservers)) {
    return own(`Both are held at ${registrar}, which registers names for brands`)
  }
  if (registrar) {
    return {
      sameOwner: false,
      reason: `Held at ${registrar}, which registers names for many brands`,
    }
  }
  // a shared host gives thousands of customers one address, so this is a hint and no more
  return found.addresses.some((address) => brand.addresses.includes(address))
    ? { sameOwner: false, reason: `Same address as ${brandDomain}` }
    : null
}
