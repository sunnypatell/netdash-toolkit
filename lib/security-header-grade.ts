import {
  enforcesSomething,
  metaPolicies,
  parsePolicies,
  scoreCsp,
  sourcesFor,
  type CspPolicy,
} from "@/lib/csp-policy"
import type { Finding, Severity } from "@/lib/findings"
import { fieldValues, hasField, type ResponseBlock } from "@/lib/http-header-parse"
import { cookiesOf, isKept, isSessionCookie, spanWords } from "@/lib/http-response"

// scored the way mdn http observatory does it, algorithm 6

export type HeaderVerdict = "effective" | "ineffective" | "missing" | "not-scored"

// what plain http:// on the same host did
export type HttpEntry = "upgrades" | "leaves" | "stays-http" | "no-redirect" | "closed"

export interface GradeContext {
  // hsts and http: sources are judged by how the page itself was reached
  https?: boolean
  certificateOk?: boolean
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

// rfc 6797 6.1: directive names are case-insensitive and the value may be quoted
function parseDirectives(value: string): Array<{ name: string; value?: string }> {
  return value
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=")
      if (eq < 0) return { name: part.toLowerCase() }
      const raw = part.slice(eq + 1).trim()
      const unquoted = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw
      return { name: part.slice(0, eq).trim().toLowerCase(), value: unquoted }
    })
}

const ONE_YEAR = 31536000
// observatory accepts 180 days as its six months
const SIX_MONTHS = 15552000

interface Hsts {
  maxAge: number
  subdomains: boolean
  preload: boolean
}

// a string says why browsers ignore the whole header
export function parseHsts(value: string): Hsts | string {
  const directives = parseDirectives(value)
  const names = directives.map((directive) => directive.name)
  const twice = names.find((name, index) => names.indexOf(name) !== index)
  if (twice) return `"${twice}" appears more than once, so browsers ignore the whole header.`
  const maxAge = directives.find((directive) => directive.name === "max-age")
  if (!maxAge) return "There is no max-age, which is required, so browsers ignore the whole header."
  if (!/^\d+$/.test(maxAge.value ?? "")) {
    return `max-age="${maxAge.value ?? ""}" is not a number of seconds, so browsers ignore the whole header.`
  }
  return {
    maxAge: Number(maxAge.value),
    subdomains: names.includes("includesubdomains"),
    preload: names.includes("preload"),
  }
}

function evaluateHsts(values: string[], _: ResponseBlock, context: GradeContext): Evaluation {
  const off = (detail: string, notes: string[] = []): Evaluation => ({
    verdict: "ineffective",
    points: -20,
    detail,
    notes,
  })
  if (values.length === 0) {
    return {
      verdict: "missing",
      points: -20,
      detail:
        "Browsers may open this site over plain http, where anyone on the path can change it.",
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
    return off(
      "The certificate is not trusted, and browsers only accept this over a clean one.",
      notes
    )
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
        detail: `Browsers use https for ${span} after a visit${hsts.subdomains ? ", subdomains included" : ""}.`,
        notes,
      }
}

export const hstsInForce = (block: ResponseBlock, context: GradeContext = {}): boolean =>
  evaluateHsts(fieldValues(block, "strict-transport-security"), block, context).points === 0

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
  const { points, says } = scoreCsp(active, https !== false)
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
    verdict: points < 0 ? "ineffective" : "effective",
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
    const open = ancestors.every((sources) => sources.some((source) => ANY_FRAME.has(source)))
    const allowed = ancestors[0].join(" ") || "'none'"
    return open
      ? {
          verdict: "ineffective",
          points: -20,
          detail: `frame-ancestors ${allowed} lets any site show this page in a frame.`,
        }
      : {
          verdict: "effective",
          points: 5,
          detail: `The policy's frame-ancestors decides who may frame it: ${allowed}.`,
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

  // html, "x-frame-options": the values form a set, and a conflicting set blocks every frame
  const set = [
    ...new Set(
      values.flatMap((value) => value.split(",")).map((value) => value.trim().toLowerCase())
    ),
  ]
  if (set.length > 1 && set.some((value) => ["deny", "allowall", "sameorigin"].includes(value))) {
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
  return {
    verdict: "ineffective",
    points: -20,
    detail: value.startsWith("allow-from")
      ? "No current browser supports ALLOW-FROM, so any site can frame this page. Use frame-ancestors in the policy."
      : `"${values[0]}" is not a value browsers know, so any site can frame this page.`,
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

function evaluatePermissionsPolicy(values: string[]): Evaluation {
  if (values.length === 0) {
    return {
      verdict: "missing",
      points: 0,
      detail: "Embedded pages follow the browser's defaults for camera, microphone and location.",
    }
  }
  // rfc 8941 dictionary of feature=allowlist entries
  const entries = values
    .flatMap((value) => value.split(/,(?![^(]*\))/))
    .map((entry) => entry.trim())
    .filter(Boolean)
  const valid = entries.filter((entry) => /^[a-z*][\w.*-]*=/.test(entry))
  if (valid.length === 0) {
    return {
      verdict: "ineffective",
      points: 0,
      detail: "Nothing in it has the feature=(allowlist) form, so browsers ignore it.",
    }
  }
  return {
    verdict: "effective",
    points: 0,
    detail: `${valid.length} browser ${valid.length === 1 ? "feature is" : "features are"} limited.`,
    notes:
      valid.length < entries.length
        ? ["One bad entry can make browsers drop the whole header. Check the syntax."]
        : [],
  }
}

const token = (value: string) => value.split(";")[0].trim().toLowerCase()

function isolation(
  accepted: Record<string, string>,
  neutral: string,
  absent: string
): Spec["evaluate"] {
  return (values) => {
    if (values.length === 0) return { verdict: "not-scored", points: 0, detail: absent }
    const value = token(values[0])
    if (values.length === 1 && accepted[value]) {
      return { verdict: "effective", points: 10, detail: accepted[value] }
    }
    if (values.length === 1 && value === neutral) {
      return {
        verdict: "ineffective",
        points: 0,
        detail: `${value} is what browsers do anyway, so it changes nothing.`,
      }
    }
    return {
      verdict: "ineffective",
      points: -5,
      detail:
        values.length > 1
          ? "It was sent more than once, so browsers ignore it."
          : `"${values[0]}" is not a value browsers know, so they ignore it.`,
    }
  }
}

function evaluateCookies(
  values: string[],
  block: ResponseBlock,
  context: GradeContext
): Evaluation {
  const cookies = cookiesOf(block).filter(isKept)
  if (cookies.length === 0) {
    return { verdict: "not-scored", points: 0, detail: "This answer leaves no cookies behind." }
  }
  const safe = hstsInForce(block, context)
  const session = cookies.filter(isSessionCookie)
  const worst: [boolean, number, string][] = [
    [
      session.some((c) => !c.secure) && !safe,
      -40,
      "A login cookie is sent over plain http, because it has no Secure flag.",
    ],
    [
      session.some((c) => !c.httpOnly),
      -30,
      "Scripts can read a login cookie, because it has no HttpOnly flag.",
    ],
    [
      cookies.some((c) => /csrf/i.test(c.name) && !c.sameSite),
      -20,
      "An anti-forgery cookie has no SameSite value.",
    ],
    [
      cookies.some(
        (c) =>
          c.sameSite !== null &&
          (!/^(?:strict|lax|none)$/i.test(c.sameSite) || (/^none$/i.test(c.sameSite) && !c.secure))
      ),
      -20,
      "A cookie has a SameSite value browsers reject.",
    ],
    [cookies.some((c) => !c.secure) && !safe, -20, "Cookies are sent over plain http too."],
    [
      session.some((c) => !c.secure),
      -10,
      "A login cookie has no Secure flag. Only HSTS protects it.",
    ],
    [cookies.some((c) => !c.secure), -5, "Cookies have no Secure flag. Only HSTS protects them."],
  ]
  const hit = worst.find(([applies]) => applies)
  if (hit) return { verdict: "ineffective", points: hit[1], detail: hit[2] }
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
        "noopener-allow-popups": "Any window that opens this page loses its hold on it.",
      },
      "unsafe-none",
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
        credentialless: "Files from other sites are loaded without cookies.",
      },
      "unsafe-none",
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
      "cross-origin",
      "Optional. Stops other sites from embedding this file."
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
    const { notes = [], fixable = true, ...result } = evaluate(values, block, context)
    const wanted = fixable && (result.verdict !== "effective" || result.points < 0)
    return {
      name,
      key,
      best,
      spec,
      learnMore,
      values,
      notes,
      ...result,
      ...(wanted && fix ? { fix } : {}),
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
    weak: "The Permissions-Policy does nothing",
    ok: "Permissions-Policy is set",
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
    const { key, name, verdict, points, values, detail, notes, fix, spec } = assessment
    // cookies are taken apart by their own checks
    if (verdict === "not-scored" || key === "set-cookie") return []
    const words = HEADLINE[key]
    const title =
      verdict === "missing"
        ? (words?.missing ?? `No ${name}`)
        : verdict === "ineffective"
          ? (words?.weak ?? `${name} does nothing`)
          : points < 0
            ? `${name} covers too short a time`
            : (words?.ok ?? `${name} is set`)
    // a long policy has a table of its own
    const evidence = key === "content-security-policy" ? "" : values.join("; ").slice(0, 300)
    return [
      {
        id: key,
        severity: severityOf(assessment),
        title,
        ...(evidence ? { evidence } : {}),
        why: [detail, ...notes].join(" "),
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
