import {
  LOOPBACK,
  enforcesSomething,
  metaPolicies,
  parsePolicies,
  scoreCsp,
  sourcesFor,
  type CspPolicy,
} from "@/lib/csp-policy"
import type { Finding, Severity } from "@/lib/findings"
import {
  fieldValues,
  framingValues,
  hasField,
  longForChrome,
  parseHsts,
  type ResponseBlock,
} from "@/lib/http-header-parse"
import {
  cookiesOf,
  isKept,
  isRefused,
  isSessionCookie,
  spanWords,
  type Cookie,
  type HstsReach,
} from "@/lib/http-response"
import { isAddress } from "@/lib/x509/names"

// scored the way mdn http observatory does it, algorithm 6

export type HeaderVerdict = "effective" | "ineffective" | "missing" | "not-scored"

// what plain http:// on the same host did
export type HttpEntry = "upgrades" | "leaves" | "stays-http" | "no-redirect" | "closed"

export interface GradeContext {
  // hsts and http: sources are judged by how the page itself was reached
  https?: boolean
  certificateOk?: boolean
  // the name or address the answer came from, when it is known
  host?: string | null
  // the start of the page, for a policy set in a meta tag
  html?: string
  httpEntry?: HttpEntry
}

export interface HeaderAssessment {
  name: string
  key: string
  verdict: HeaderVerdict
  // every field line for this name, in the order received
  values: string[]
  points: number
  // the most this check can add
  best: number
  // the one sentence that decides the verdict
  detail: string
  spec: string
  // observations that do not change the verdict
  notes: string[]
  // the header line to add, when one line fixes it
  fix?: string
  // it takes the place of the line sent now, because a second one would not count
  replaces?: boolean
  learnMore: string
}

export interface HeaderGrade {
  score: number
  grade: string
  assessments: HeaderAssessment[]
  // extras are held back below this many points
  extrasCounted: boolean
}

interface Evaluation {
  verdict: HeaderVerdict
  points: number
  detail: string
  notes?: string[]
  // false when adding the usual line would not help
  fixable?: boolean
  // browsers read a second line of this header together with the first
  joins?: boolean
}

interface Spec {
  name: string
  key: string
  best: number
  spec: string
  fix?: string
  learnMore: string
  evaluate: (values: string[], block: ResponseBlock, context: GradeContext) => Evaluation
}

export const EXTRA_CREDIT_FROM = 90

const ONE_YEAR = 31536000
// observatory accepts 180 days as its six months
const SIX_MONTHS = 15552000

// rfc 6797 8.1.1 and 8.3: a host known only by its address never gets a rule
export const isNameless = (host: string | null | undefined): boolean =>
  typeof host === "string" && isAddress(host.replace(/^\[|\]$/g, ""))

function evaluateHsts(values: string[], _: ResponseBlock, context: GradeContext): Evaluation {
  if (context.https !== false && isNameless(context.host)) {
    return {
      verdict: values.length > 0 ? "ineffective" : "not-scored",
      points: 0,
      fixable: false,
      detail: "Browsers apply this rule to names only, not to a bare address.",
    }
  }
  const off = (detail: string, notes: string[] = []): Evaluation => ({
    verdict: "ineffective",
    points: -20,
    detail,
    notes,
  })
  if (values.length === 0) {
    const plain = context.https === false
    return {
      verdict: "missing",
      points: -20,
      fixable: !plain,
      detail: plain
        ? "The page came over plain http, where browsers ignore this header. Move it to https first."
        : "Browsers may open this site over plain http, where anyone on the path can change it.",
    }
  }
  const notes =
    values.length > 1
      ? [`It was sent ${values.length} times. Browsers read only the first (RFC 6797 §8.1).`]
      : []
  // rfc 6797 8.1: a policy that arrives over http is ignored
  if (context.https === false) {
    return {
      ...off("It was sent over plain http, where browsers ignore it.", notes),
      fixable: false,
    }
  }
  if (context.certificateOk === false) {
    return {
      ...off(
        "The certificate is not trusted, and browsers only accept this over a clean one. Fix the certificate first.",
        notes
      ),
      fixable: false,
    }
  }
  const hsts = parseHsts(values[0])
  if (typeof hsts === "string") return off(hsts, notes)
  if (hsts.maxAge === 0) {
    return off("max-age=0 tells browsers to forget the rule, so it is switched off.", notes)
  }
  if (!hsts.subdomains) {
    notes.push("includeSubDomains is absent, so subdomains can still be opened over plain http.")
  }
  const span = spanWords(hsts.maxAge)
  return hsts.maxAge < SIX_MONTHS
    ? {
        verdict: "effective",
        points: -10,
        detail: `Browsers use https for ${span} after a visit. Under six months costs points.`,
        notes,
      }
    : {
        verdict: "effective",
        points: 0,
        detail: `Browsers use https for ${span} after a visit${hsts.subdomains ? ", subdomains included" : ""}.${longForChrome(hsts) ? " Chrome stops at 1 year." : ""}`,
        notes,
      }
}

// rfc 6797 14.4: a cookie with a domain also goes to names the https rule may not cover
export function hstsReach(
  block: ResponseBlock,
  context: GradeContext = {}
): (cookie: Cookie) => HstsReach {
  const values = fieldValues(block, "strict-transport-security")
  const inForce = evaluateHsts(values, block, context).verdict === "effective"
  const hsts = inForce ? parseHsts(values[0]) : ""
  if (typeof hsts === "string") return () => "none"
  const own = context.host?.toLowerCase()
  return ({ domain }) =>
    domain === null || (hsts.subdomains && (!own || domain.toLowerCase() === own)) ? "all" : "some"
}

export function policiesOf(block: ResponseBlock, html = ""): CspPolicy[] {
  return [
    ...parsePolicies(fieldValues(block, "content-security-policy")),
    ...parsePolicies(metaPolicies(html), "page"),
  ]
}

function evaluateCsp(
  values: string[],
  block: ResponseBlock,
  { https, html }: GradeContext
): Evaluation {
  const policies = policiesOf(block, html)
  const active = policies.filter(enforcesSomething)
  if (active.length === 0) {
    const trial = hasField(block, "content-security-policy-report-only")
    return {
      verdict: values.length > 0 ? "ineffective" : "missing",
      points: policies.some(({ directives }) => directives.length > 0) ? -20 : -25,
      // the policy on trial is the one to send, not a fresh start
      fixable: !trial,
      detail: trial
        ? "Only a report-only policy is sent. It reports problems and blocks nothing. Once the reports are quiet, send the same value as Content-Security-Policy."
        : policies.length > 0
          ? "It contains only reporting directives, so nothing is blocked."
          : values.length > 0
            ? "It is empty, so nothing is restricted."
            : "Nothing limits which scripts run, so one injected script can do anything the page can.",
    }
  }
  const { points, says, partly } = scoreCsp(active, https !== false)
  const notes: string[] = []
  if (active.length > 1) {
    notes.push(
      `${active.length} policies are sent and all of them are enforced (CSP Level 3 §3.1).`
    )
  }
  if (active.some((policy) => policy.from === "page")) {
    notes.push("Part of the policy is set in a meta tag, which cannot restrict framing.")
  }
  const [first] = active
  if (first.repeated.length > 0) notes.push(`Repeated: ${first.repeated.join(", ")}.`)
  return {
    verdict: points < 0 && !partly ? "ineffective" : "effective",
    points,
    detail: `Enforced: ${says}.`,
    notes,
    fixable: false,
  }
}

const ANY_FRAME = new Set(["*", "http:", "https:", "http://*", "https://*"])

function evaluateFraming(values: string[], block: ResponseBlock): Evaluation {
  const ancestors = policiesOf(block)
    .map((policy) => sourcesFor(policy, "frame-ancestors"))
    .filter((sources) => sources !== null)
  if (ancestors.length > 0) {
    const limits = ancestors
      .filter((sources) => !sources.some((source) => ANY_FRAME.has(source)))
      .map((sources) => sources.join(" ") || "'none'")
    return limits.length === 0
      ? {
          verdict: "ineffective",
          points: -20,
          detail: `frame-ancestors ${ancestors[0].join(" ")} lets any site show this page in a frame. Change it to 'self', or name the sites that may.`,
          // browsers ignore x-frame-options beside it
          fixable: false,
        }
      : {
          verdict: "effective",
          points: 5,
          detail:
            limits.length > 1
              ? `Each policy's frame-ancestors has to allow a site before it may frame this page: ${limits.join("; ")}.`
              : `The policy's frame-ancestors decides who may frame it: ${limits[0]}.`,
          notes:
            values.length > 0
              ? ["Browsers ignore X-Frame-Options when frame-ancestors is set."]
              : [],
        }
  }
  if (values.length === 0) {
    return {
      verdict: "missing",
      points: -20,
      detail:
        "Any site can show this page in an invisible frame and trick people into clicking it.",
    }
  }

  const { values: set, conflict } = framingValues(values)
  if (conflict) {
    return {
      verdict: "effective",
      points: 5,
      detail: "The values contradict each other, so browsers refuse every frame.",
      notes: [`Sent: ${set.join(", ")}. Send one value.`],
    }
  }
  const [value] = set
  if (value === "deny" || value === "sameorigin") {
    return {
      verdict: "effective",
      points: 5,
      detail:
        value === "deny" ? "No site may frame this page." : "Only this site may frame this page.",
    }
  }
  const named = value.startsWith("allow-from")
  return {
    verdict: "ineffective",
    points: -20,
    detail: named
      ? "No current browser supports ALLOW-FROM, so any site can frame this page. Name the site in the policy's frame-ancestors instead."
      : `"${values[0]}" is not a value browsers know, so any site can frame this page.`,
    // sameorigin would shut out the site this line was meant to let in
    fixable: !named,
  }
}

function evaluateContentTypeOptions(values: string[]): Evaluation {
  if (values.length === 0) {
    return {
      verdict: "missing",
      points: -5,
      detail: "Browsers may run an uploaded file as script when its type is declared wrongly.",
    }
  }
  // fetch standard, "determine nosniff": only the first value counts
  if (values[0].split(",")[0].trim().toLowerCase() === "nosniff") {
    return { verdict: "effective", points: 0, detail: "Browsers trust the declared file type." }
  }
  return {
    verdict: "ineffective",
    points: -5,
    detail: `"${values[0]}" is not nosniff, the only value browsers accept.`,
  }
}

const PRIVATE_REFERRER = [
  "no-referrer",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
]
const LEAKY_REFERRER = [
  "origin",
  "origin-when-cross-origin",
  "unsafe-url",
  "no-referrer-when-downgrade",
]

// referrer policy 4.1 is a comma list: whitespace pads a token, it never separates two
function referrerTokens(values: string[]): string[] {
  return values
    .flatMap((value) => value.split(","))
    .map((token) => token.trim())
    .filter(Boolean)
}

export function effectiveReferrerPolicy(values: string[]): string | null {
  // the last token a browser knows wins, so a modern value can follow its fallback
  const known = referrerTokens(values)
    .map((token) => token.toLowerCase())
    .filter((token) => [...PRIVATE_REFERRER, ...LEAKY_REFERRER].includes(token))
  return known.at(-1) ?? null
}

function evaluateReferrerPolicy(values: string[]): Evaluation {
  if (values.length === 0) {
    return {
      verdict: "missing",
      points: 0,
      detail: "Browsers fall back to strict-origin-when-cross-origin, which is a good default.",
    }
  }
  const policy = effectiveReferrerPolicy(values)
  const tokens = referrerTokens(values)
  if (!policy) {
    const spaced = tokens.some((token) => /\s/.test(token))
    return {
      verdict: "ineffective",
      points: -5,
      detail: `"${values.join(", ")}" is not a policy browsers know, so they use their default.${spaced ? " Separate policies with a comma, not a space." : ""}`,
    }
  }
  const notes =
    tokens.length > 1 ? [`${tokens.length} values were sent; browsers use ${policy}.`] : []
  return LEAKY_REFERRER.includes(policy)
    ? {
        verdict: "ineffective",
        points: -5,
        detail: `${policy} tells other sites more about the visitor than the browser default would.`,
        notes,
      }
    : { verdict: "effective", points: 5, detail: `${policy} keeps full addresses private.`, notes }
}

// rfc 9651 3.2, one member of a dictionary: feature=(allowlist)
const SF_KEY = String.raw`[a-z*][a-z\d_.*-]*`
const SF_ITEM = String.raw`(?:"(?:[^"\\]|\\["\\])*"|[A-Za-z*][\w!#$%&'*+.^|~:/-]*|-?\d+(?:\.\d+)?|\?[01]|:[\w+/=]*:)`
const SF_PARAMS = `(?:; *${SF_KEY}(?:=${SF_ITEM})?)*`
const SF_LIST = String.raw`\( *(?:${SF_ITEM}${SF_PARAMS}(?: +${SF_ITEM}${SF_PARAMS})*)? *\)`
const SF_MEMBER = new RegExp(`^(${SF_KEY})(?:=(${SF_ITEM}|${SF_LIST}))?${SF_PARAMS}$`)

const features = (count: number) =>
  `${count} browser ${count === 1 ? "feature is" : "features are"}`

function evaluatePermissionsPolicy(values: string[]): Evaluation {
  if (values.length === 0) {
    return {
      verdict: "missing",
      points: 0,
      detail: "Embedded pages follow the browser's defaults for camera, microphone and location.",
    }
  }
  const nothing = (detail: string, joins = false): Evaluation => ({
    verdict: "ineffective",
    points: 0,
    detail,
    joins,
  })
  const text = values.join(", ").trim()
  if (!text) return nothing("It is empty, so nothing is limited.")
  // a later entry for the same feature replaces the earlier one
  const rules = new Map<string, string>()
  for (const entry of text.split(/,(?![^(]*\))/).map((part) => part.trim())) {
    const member = SF_MEMBER.exec(entry)
    if (!member) {
      return nothing(
        `Browsers drop the whole header, because ${entry ? `"${entry}" does not have the feature=(allowlist) form` : "an entry between two commas is empty"}.`
      )
    }
    rules.set(member[1], member[2] ?? "")
  }
  rules.delete("interest-cohort")
  if (rules.size === 0) {
    return nothing(
      "interest-cohort was a switch for FLoC, which browsers no longer have, so nothing is limited.",
      true
    )
  }
  const open = [...rules.values()].filter((list) => /^\*$|[( ]\*[ );]/.test(list)).length
  const limited = rules.size - open
  if (limited === 0) {
    return nothing(`${features(open)} opened to every site, and none is limited.`, true)
  }
  return {
    verdict: "effective",
    points: 0,
    detail: `${features(limited)} limited${open > 0 ? `, ${open} opened to every site` : ""}. Firefox and Safari ignore this header.`,
  }
}

// a structured field item, so small letters only, and what follows has to be a real parameter
const SF_TOKEN = new RegExp(`^([a-z-]+)${SF_PARAMS}$`)

const DEFAULT = {
  "unsafe-none": "unsafe-none is what browsers do anyway, so it changes nothing.",
}

function isolation(
  accepted: Record<string, string>,
  neutral: Record<string, string>,
  absent: string,
  // html obtains these two in a secure context only, as structured fields; fetch compares the text
  structured = true
): Spec["evaluate"] {
  return (values, _, { https, host }) => {
    if (values.length === 0) return { verdict: "not-scored", points: 0, detail: absent }
    const value = structured ? (SF_TOKEN.exec(values[0])?.[1] ?? "") : values[0]
    if (structured && https === false && !LOOPBACK.test(`http://${host}`)) {
      return {
        verdict: "ineffective",
        points: 0,
        detail: "Browsers ignore it on plain http pages, except on localhost.",
      }
    }
    if (values.length === 1 && accepted[value]) {
      return { verdict: "effective", points: 10, detail: accepted[value] }
    }
    if (values.length === 1 && neutral[value]) {
      return { verdict: "ineffective", points: 0, detail: neutral[value] }
    }
    const meant = values[0].split(";")[0].trim().toLowerCase()
    const hint = accepted[meant] || neutral[meant] ? ` Write exactly ${meant}.` : ""
    return {
      verdict: "ineffective",
      points: -5,
      detail:
        values.length > 1
          ? "It was sent more than once, so browsers ignore it."
          : `"${values[0]}" is not a value browsers know, so they ignore it.${hint}`,
    }
  }
}

function evaluateCookies(
  values: string[],
  block: ResponseBlock,
  context: GradeContext
): Evaluation {
  // observatory grades the cookies left in its jar, and a jar refuses the same ones browsers do
  const cookies = cookiesOf(block).filter((c) => isKept(c) && !isRefused(c, context.host))
  if (cookies.length === 0) {
    return { verdict: "not-scored", points: 0, detail: "This answer leaves no cookies behind." }
  }
  const reach = hstsReach(block, context)
  // observatory counts the https rule only from six months on
  const hsts = evaluateHsts(fieldValues(block, "strict-transport-security"), block, context)
  const counts = hsts.verdict === "effective" && hsts.points === 0
  const short = counts ? "" : ", and for less than six months"
  const session = cookies.filter(isSessionCookie)
  const bare = cookies.filter((c) => !c.secure)
  const bareSession = session.filter((c) => !c.secure)
  const says = (list: Cookie[], open: string, partly: string, only: string) =>
    list.some((c) => reach(c) === "none")
      ? open
      : list.some((c) => reach(c) === "some")
        ? partly
        : `${only}${short}.`
  const login = says(
    bareSession,
    "A login cookie is sent over plain http, because it has no Secure flag.",
    "A login cookie has no Secure flag, and HSTS does not cover every name it goes to.",
    "A login cookie has no Secure flag. Only HSTS protects it"
  )
  const any = says(
    bare,
    "Cookies are sent over plain http too.",
    "Cookies have no Secure flag, and HSTS does not cover every name they go to.",
    "Cookies have no Secure flag. Only HSTS protects them"
  )
  const worst: [Cookie[], number, string][] = [
    [counts ? [] : bareSession, -40, login],
    [
      session.filter((c) => !c.httpOnly),
      -30,
      "Scripts can read a login cookie, because it has no HttpOnly flag.",
    ],
    [
      cookies.filter((c) => /csrf/i.test(c.name) && !c.sameSite),
      -20,
      "An anti-forgery cookie has no SameSite value.",
    ],
    [
      cookies.filter(
        (c) =>
          c.sameSite !== null &&
          (!/^(?:strict|lax|none)$/i.test(c.sameSite) || (/^none$/i.test(c.sameSite) && !c.secure))
      ),
      -20,
      "A cookie has a SameSite value browsers do not know, or None without Secure.",
    ],
    [counts ? [] : bare, -20, any],
    [bareSession, -10, login],
    [bare, -5, any],
  ]
  const hit = worst.find(([matches]) => matches.length > 0)
  if (hit) {
    const [, points, detail] = hit
    return { verdict: "ineffective", points, detail }
  }
  const count = `${cookies.length} ${cookies.length === 1 ? "cookie" : "cookies"}`
  return cookies.every((c) => c.sameSite)
    ? { verdict: "effective", points: 5, detail: `${count} set, with Secure and SameSite.` }
    : {
        verdict: "effective",
        points: 0,
        detail: `${count} set, with Secure but not always SameSite.`,
      }
}

const ENTRY: Record<HttpEntry, [verdict: HeaderVerdict, points: number, detail: string]> = {
  upgrades: ["effective", 0, "Plain http redirects to https on the same name."],
  closed: ["effective", 0, "Nothing answers on plain http, so there is nothing to redirect."],
  leaves: [
    "ineffective",
    -5,
    "Plain http redirects straight to another name, so browsers never learn this name's https rule.",
  ],
  "stays-http": [
    "ineffective",
    -10,
    "The first redirect from plain http goes to plain http again.",
  ],
  "no-redirect": ["ineffective", -20, "Plain http answers without moving visitors to https."],
}

const MDN = "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers"

const SPECS: Spec[] = [
  {
    name: "Content-Security-Policy",
    key: "content-security-policy",
    best: 10,
    spec: "CSP Level 3",
    fix: "Content-Security-Policy-Report-Only: default-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
    learnMore: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP",
    evaluate: evaluateCsp,
  },
  {
    name: "Strict-Transport-Security",
    key: "strict-transport-security",
    best: 0,
    spec: "RFC 6797",
    fix: "Strict-Transport-Security: max-age=31536000; includeSubDomains",
    learnMore: `${MDN}/Strict-Transport-Security`,
    evaluate: evaluateHsts,
  },
  {
    name: "X-Frame-Options",
    key: "x-frame-options",
    best: 5,
    spec: "HTML, X-Frame-Options",
    fix: "X-Frame-Options: SAMEORIGIN",
    learnMore: `${MDN}/X-Frame-Options`,
    evaluate: evaluateFraming,
  },
  {
    name: "Cookies",
    key: "set-cookie",
    best: 5,
    spec: "RFC 6265bis",
    learnMore: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies",
    evaluate: evaluateCookies,
  },
  {
    name: "X-Content-Type-Options",
    key: "x-content-type-options",
    best: 0,
    spec: "Fetch, determine nosniff",
    fix: "X-Content-Type-Options: nosniff",
    learnMore: `${MDN}/X-Content-Type-Options`,
    evaluate: evaluateContentTypeOptions,
  },
  {
    name: "Referrer-Policy",
    key: "referrer-policy",
    best: 5,
    spec: "Referrer Policy",
    fix: "Referrer-Policy: strict-origin-when-cross-origin",
    learnMore: `${MDN}/Referrer-Policy`,
    evaluate: evaluateReferrerPolicy,
  },
  {
    name: "Cross-Origin-Opener-Policy",
    key: "cross-origin-opener-policy",
    best: 10,
    spec: "HTML, opener policy",
    learnMore: `${MDN}/Cross-Origin-Opener-Policy`,
    evaluate: isolation(
      {
        "same-origin": "Windows from other sites cannot reach this page.",
        "same-origin-allow-popups":
          "Other sites cannot reach this page; its own popups still work.",
        "noopener-allow-popups":
          "Any window that opens this page loses its hold on it. Firefox ignores this value.",
      },
      DEFAULT,
      "Optional. Cuts the tie to windows of other sites."
    ),
  },
  {
    name: "Cross-Origin-Embedder-Policy",
    key: "cross-origin-embedder-policy",
    best: 10,
    spec: "HTML, embedder policy",
    learnMore: `${MDN}/Cross-Origin-Embedder-Policy`,
    evaluate: isolation(
      {
        "require-corp": "Only files that agree to be embedded are loaded.",
        credentialless:
          "Files from other sites are loaded without cookies. Safari ignores this value.",
      },
      DEFAULT,
      "Optional, and it breaks embeds from sites that have not opted in."
    ),
  },
  {
    name: "Cross-Origin-Resource-Policy",
    key: "cross-origin-resource-policy",
    best: 10,
    spec: "Fetch, CORP",
    learnMore: `${MDN}/Cross-Origin-Resource-Policy`,
    evaluate: isolation(
      {
        "same-origin": "Other sites cannot embed this file.",
        "same-site": "Only this site and its subdomains can embed this file.",
      },
      {
        "cross-origin":
          "Any site may embed this file. Pages that only load files with permission (COEP) need it; for the rest it changes nothing.",
      },
      "Optional. Stops other sites from embedding this file.",
      false
    ),
  },
  {
    name: "Permissions-Policy",
    key: "permissions-policy",
    best: 0,
    spec: "Permissions Policy",
    fix: "Permissions-Policy: geolocation=(), camera=(), microphone=()",
    learnMore: `${MDN}/Permissions-Policy`,
    evaluate: evaluatePermissionsPolicy,
  },
]

export function assessBlock(block: ResponseBlock, context: GradeContext = {}): HeaderAssessment[] {
  const list = SPECS.map(({ evaluate, name, key, best, spec, fix, learnMore }) => {
    const values = fieldValues(block, key)
    const { notes = [], fixable = true, joins, ...result } = evaluate(values, block, context)
    const wanted = fixable && (result.verdict !== "effective" || result.points < 0)
    const replaces = values.length > 0 && !joins && fix?.startsWith(`${name}:`)
    return {
      name,
      key,
      best,
      spec,
      learnMore,
      values,
      notes,
      ...result,
      ...(wanted && fix ? { fix, ...(replaces ? { replaces } : {}) } : {}),
    }
  })
  if (!context.httpEntry) return list
  const [verdict, points, detail] = ENTRY[context.httpEntry]
  return [
    ...list,
    {
      name: "Redirect to https",
      key: "redirection",
      best: 0,
      spec: "MDN HTTP Observatory",
      learnMore:
        "https://developer.mozilla.org/en-US/docs/Web/Security/Practical_implementation_guides/TLS#http_redirection",
      values: [],
      notes: [],
      verdict,
      points,
      detail,
    },
  ]
}

const GRADES: [from: number, grade: string][] = [
  [100, "A+"],
  [90, "A"],
  [85, "A-"],
  [80, "B+"],
  [70, "B"],
  [65, "B-"],
  [60, "C+"],
  [50, "C"],
  [45, "C-"],
  [40, "D+"],
  [30, "D"],
  [25, "D-"],
]

export const gradeFor = (score: number): string =>
  GRADES.find(([from]) => score >= from)?.[1] ?? "F"

export function gradeBlock(block: ResponseBlock, context: GradeContext = {}): HeaderGrade {
  const assessments = assessBlock(block, context)
  const sum = (points: number[]) => points.reduce((total, next) => total + next, 0)
  const base = 100 + sum(assessments.map(({ points }) => Math.min(0, points)))
  const extrasCounted = base >= EXTRA_CREDIT_FROM
  const extras = extrasCounted ? sum(assessments.map(({ points }) => Math.max(0, points))) : 0
  const score = Math.max(0, base + extras)
  return { score, grade: gradeFor(score), assessments, extrasCounted }
}

const HEADLINE: Record<string, { missing: string; weak: string; ok: string }> = {
  "content-security-policy": {
    missing: "No Content-Security-Policy",
    weak: "The Content-Security-Policy is weak",
    ok: "Content-Security-Policy is enforced",
  },
  "strict-transport-security": {
    missing: "No Strict-Transport-Security",
    weak: "Strict-Transport-Security does nothing",
    ok: "Strict-Transport-Security is on",
  },
  "x-frame-options": {
    missing: "Any site can put this page in a frame",
    weak: "Any site can put this page in a frame",
    ok: "Framing is restricted",
  },
  "x-content-type-options": {
    missing: "No X-Content-Type-Options",
    weak: "X-Content-Type-Options does nothing",
    ok: "File types are not guessed",
  },
  "referrer-policy": {
    missing: "No Referrer-Policy",
    weak: "The Referrer-Policy does not protect visitors",
    ok: "Referrer-Policy is set",
  },
  "permissions-policy": {
    missing: "No Permissions-Policy",
    weak: "The Permissions-Policy limits nothing",
    ok: "Permissions-Policy is set",
  },
  "cross-origin-resource-policy": {
    missing: "No Cross-Origin-Resource-Policy",
    weak: "Cross-Origin-Resource-Policy keeps no site out",
    ok: "Cross-Origin-Resource-Policy is set",
  },
  redirection: {
    missing: "Plain http is not moved to https",
    weak: "The move from plain http to https is not clean",
    ok: "Plain http leads to https",
  },
}

function severityOf({ verdict, points }: HeaderAssessment): Severity {
  if (points <= -20) return "risk"
  if (points < 0) return "improve"
  return verdict === "effective" ? "ok" : "info"
}

// one finding per check worth reading; optional headers that are simply absent stay in the table
export function gradeFindings(grade: HeaderGrade): Finding[] {
  return grade.assessments.flatMap((assessment): Finding[] => {
    const { key, name, verdict, points, values, detail, notes, fix, replaces, spec } = assessment
    // cookies are taken apart by their own checks
    if (verdict === "not-scored" || key === "set-cookie") return []
    const words = HEADLINE[key]
    const title =
      verdict === "missing"
        ? (words?.missing ?? `No ${name}`)
        : verdict === "ineffective"
          ? (words?.weak ?? `${name} does nothing`)
          : points < 0
            ? key === "strict-transport-security"
              ? `${name} covers too short a time`
              : (words?.weak ?? `${name} is weak`)
            : (words?.ok ?? `${name} is set`)
    // a long policy has a table of its own
    const evidence = key === "content-security-policy" ? "" : values.join("; ").slice(0, 300)
    return [
      {
        id: key,
        severity: severityOf(assessment),
        title,
        ...(evidence ? { evidence } : {}),
        why: [
          detail,
          ...notes,
          ...(replaces ? ["Change the line you send now, do not add a second one."] : []),
        ].join(" "),
        ...(fix ? { fix } : {}),
        source: spec,
      },
    ]
  })
}

// ---- hsts preload, the requirements at hstspreload.org

export interface Preload {
  // the name the checks looked at, or null for a paste that does not say
  host: string | null
  checks: PreloadCheck[]
}

export interface PreloadCheck {
  label: string
  state: "ok" | "fail" | "unknown"
  detail: string
}

export function preloadChecks(
  block: ResponseBlock,
  { certificateOk, httpEntry, https }: GradeContext = {}
): PreloadCheck[] {
  const value = fieldValues(block, "strict-transport-security")[0]
  const hsts = value === undefined || https === false ? null : parseHsts(value)
  const read = hsts !== null && typeof hsts !== "string" ? hsts : null
  const absent = "The header is not in force."
  return [
    {
      label: "max-age of at least one year",
      state: read && read.maxAge >= ONE_YEAR ? "ok" : "fail",
      detail: read ? `max-age=${read.maxAge}, ${spanWords(read.maxAge)}` : absent,
    },
    {
      label: "includeSubDomains",
      state: read?.subdomains ? "ok" : "fail",
      detail: read ? (read.subdomains ? "Present" : "Missing") : absent,
    },
    {
      label: "preload",
      state: read?.preload ? "ok" : "fail",
      detail: read ? (read.preload ? "Present" : "Missing") : absent,
    },
    {
      label: "Valid certificate",
      state: certificateOk === undefined ? "unknown" : certificateOk ? "ok" : "fail",
      detail:
        certificateOk === undefined
          ? "Headers alone do not show it"
          : certificateOk
            ? "Trusted"
            : "Not trusted",
    },
    {
      label: "Plain http goes to https on the same name first",
      state:
        httpEntry === undefined
          ? "unknown"
          : httpEntry === "upgrades" || httpEntry === "closed"
            ? "ok"
            : "fail",
      detail: httpEntry === undefined ? "Not tested" : ENTRY[httpEntry][2],
    },
  ]
}
