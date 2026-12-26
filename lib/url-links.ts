// what a link says about itself before anything is requested

const TRACKERS: Array<[pattern: RegExp, owner: string, host?: RegExp]> = [
  [/^utm_/i, "campaign tag"],
  [/^(?:gclid|gclsrc|dclid|gbraid|wbraid|gad_\w+|srsltid|_gl|_ga)$/i, "Google Ads"],
  [/^(?:fbclid|fb_action_\w+|fb_source|igshid|igsh)$/i, "Meta"],
  [/^msclkid$/i, "Microsoft Ads"],
  [/^(?:twclid|ref_src|ref_url)$/i, "X"],
  [/^ttclid$/i, "TikTok"],
  [/^(?:yclid|ysclid|_openstat)$/i, "Yandex"],
  [/^(?:li_fat_id|trk|trkCampaign|trackingId)$/i, "LinkedIn"],
  [/^epik$/i, "Pinterest"],
  [/^(?:mc_cid|mc_eid)$/i, "Mailchimp"],
  [/^(?:_hsenc|_hsmi|__hssc|__hstc|__hsfp|hsCtaTracking)$/i, "HubSpot"],
  [/^mkt_tok$/i, "Marketo"],
  [
    /^(?:vero_id|vero_conv|oly_enc_id|oly_anon_id|ml_subscriber\w*|_kx|wickedid|s_cid|irclickid|cjevent|rb_clickid|_branch_match_id)$/i,
    "email or ad tracking",
  ],
  [/^(?:si|feature|pp)$/, "YouTube", /(?:^|\.)(?:youtube\.com|youtu\.be)$/],
  [/^(?:si|context)$/, "Spotify", /(?:^|\.)spotify\.com$/],
  [
    /^(?:pd_rd_\w+|pf_rd_\w+|ref_?|qid|sr|crid|sprefix|dib|dib_tag|content-id)$/,
    "Amazon",
    /(?:^|\.)amazon\.[a-z.]+$/,
  ],
  [/^(?:spm|scm|algo_\w+|pdp_\w+)$/, "AliExpress", /(?:^|\.)(?:aliexpress|alibaba)\.[a-z.]+$/],
]

export function trackerOf(key: string, host: string | null): string | null {
  const hit = TRACKERS.find(
    ([pattern, , only]) => pattern.test(key) && (!only || (host !== null && only.test(host)))
  )
  return hit ? hit[1] : null
}

export interface Unwrapped {
  // the services that wrapped it, outermost first
  by: string[]
  url: string
}

interface Wrapper {
  name: string
  matches: (url: URL) => boolean
  open: (url: URL) => string | null
}

const param =
  (...names: string[]) =>
  (url: URL): string | null =>
    names.map((name) => url.searchParams.get(name)).find(Boolean) ?? null

const on =
  (host: RegExp, path?: RegExp) =>
  (url: URL): boolean =>
    host.test(url.hostname) && (!path || path.test(url.pathname))

function decodeLoose(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

// urldefense v2 writes % as - and / as _
const openProofpointV2 = (url: URL): string | null =>
  decodeLoose((param("u")(url) ?? "").replaceAll("-", "%").replaceAll("_", "/"))

const RUN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

// v3 swaps odd characters for * (one) or **x (a run) and keeps them in base64 after the link
function openProofpointV3(url: URL): string | null {
  const match = /\/v3\/__(.+?)__;([\w-]*)/.exec(url.href)
  if (!match) return null
  const bytes = atob(match[2].replaceAll("-", "+").replaceAll("_", "/"))
  const kept = [...new TextDecoder().decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0)))]
  let used = 0
  const text = decodeLoose(match[1]).replace(/\*(\*.)?/g, (_, run?: string) => {
    const length = run ? RUN.indexOf(run[1]) + 2 : 1
    const part = kept.slice(used, used + length).join("")
    used += length
    return part
  })
  // some mail servers fold the two slashes into one on the way
  return text.replace(/^([a-z0-9+.-]+:\/)([^/])/i, "$1/$2")
}

const URL_DEFENSE = /(?:^|\.)urldefense\.(?:com|us|proofpoint\.com)$/

const WRAPPERS: Wrapper[] = [
  {
    name: "Microsoft Safe Links",
    matches: on(/\.safelinks\.protection\.(?:outlook\.com|office365\.us)$/),
    open: param("url"),
  },
  {
    name: "Microsoft Safe Links",
    matches: on(/^statics\.teams\.cdn\.office\.net$/, /safelinks/),
    open: param("url"),
  },
  {
    name: "Proofpoint URL Defense",
    matches: on(URL_DEFENSE, /^\/v1\//),
    open: param("u"),
  },
  {
    name: "Proofpoint URL Defense",
    matches: on(URL_DEFENSE, /^\/v2\//),
    open: openProofpointV2,
  },
  {
    name: "Proofpoint URL Defense",
    matches: on(URL_DEFENSE, /^\/v3\//),
    open: openProofpointV3,
  },
  {
    name: "Barracuda",
    matches: on(/^linkprotect\.cudasvc\.com$/, /^\/url$/),
    open: param("a"),
  },
  {
    name: "Cisco Secure Email",
    matches: on(/^secure-web\.cisco\.com$/),
    open: (url) => /\/(https?%3A.+)$/i.exec(url.pathname)?.[1] ?? null,
  },
  {
    name: "Trend Micro",
    matches: on(/\.trendmicro\.com$/, /\/clicktime\//),
    open: param("url"),
  },
  {
    name: "Google",
    matches: on(/^(?:www\.)?google\.[a-z.]+$/, /^\/url$/),
    open: param("q", "url"),
  },
  {
    name: "Facebook",
    matches: on(/^lm?\.(?:facebook|instagram)\.com$/),
    open: param("u"),
  },
  {
    name: "YouTube",
    matches: on(/^(?:www\.|m\.)?youtube\.com$/, /^\/redirect$/),
    open: param("q"),
  },
  { name: "Slack", matches: on(/^slack-redir\.net$/), open: param("url") },
  { name: "Reddit", matches: on(/^out\.reddit\.com$/), open: param("url") },
  { name: "DuckDuckGo", matches: on(/^duckduckgo\.com$/, /^\/l\/?$/), open: param("uddg") },
  {
    name: "Steam",
    matches: on(/^steamcommunity\.com$/, /^\/linkfilter\/?$/),
    open: param("u", "url"),
  },
  {
    name: "LinkedIn",
    matches: on(/^(?:www\.)?linkedin\.com$/, /^\/redir\//),
    open: param("url"),
  },
  { name: "VK", matches: on(/^(?:m\.)?vk\.com$/, /^\/away(?:\.php)?$/), open: param("to") },
]

// a link that was wrapped or forwarded twice arrives encoded once more
export function unfoldLink(link: string): string {
  const next = /^(?:https?|ftp)%/i.test(link) ? decodeLoose(link) : link
  return next === link ? link : unfoldLink(next)
}

// the target of one wrapper, written as the wrapper has it
export function openWrapper(href: string): { by: string; url: string } | null {
  try {
    const outer = new URL(href)
    const wrapper = WRAPPERS.find((entry) => entry.matches(outer))
    const url = unfoldLink(wrapper?.open(outer) ?? "")
    return wrapper && /^(?:https?|ftp):$/.test(new URL(url).protocol)
      ? { by: wrapper.name, url }
      : null
  } catch {
    return null
  }
}

// some wrappers carry the real address in plain sight, so no request is needed to read it
export function unwrapLink(href: string): Unwrapped | null {
  const by: string[] = []
  let current = href
  while (by.length < 5) {
    const layer = openWrapper(current)
    if (!layer || !/^https?:/i.test(layer.url)) break
    by.push(layer.by)
    current = new URL(layer.url).href
  }
  return by.length > 0 ? { by, url: current } : null
}

export function stripTracking(href: string): { url: string; removed: string[] } {
  const url = new URL(href)
  const tracks = (key: string) => trackerOf(key, url.hostname) !== null
  const removed = [...new Set([...url.searchParams.keys()].filter(tracks))]
  // rebuilt from the raw text, since searchparams would re-encode what it keeps
  const kept = url.search
    .slice(1)
    .split("&")
    .filter((pair) => {
      try {
        return !tracks(decodeURIComponent(pair.split("=")[0].replaceAll("+", " ")))
      } catch {
        return true
      }
    })
  if (removed.length > 0) url.search = kept.filter(Boolean).join("&")
  return { url: url.href, removed }
}

const SHORTENERS = new Set([
  "bit.ly",
  "bitly.com",
  "buff.ly",
  "cutt.ly",
  "dub.sh",
  "goo.gl",
  "is.gd",
  "j.mp",
  "lnkd.in",
  "ow.ly",
  "qrco.de",
  "rb.gy",
  "rebrand.ly",
  "s.id",
  "short.io",
  "shorturl.at",
  "smarturl.it",
  "t.co",
  "t.ly",
  "tiny.cc",
  "tiny.one",
  "tinyurl.com",
  "trib.al",
  "v.gd",
])

export const isShortener = (hostname: string): boolean =>
  SHORTENERS.has(hostname.replace(/^www\./, ""))
