import type { Finding } from "@/lib/findings"

export interface CspDirective {
  name: string
  sources: string[]
}

export interface CspPolicy {
  from: "header" | "page"
  text: string
  // first copy of each directive, which is the one browsers use
  directives: CspDirective[]
  repeated: string[]
}

export const DIRECTIVES: Record<string, string> = {
  "default-src": "everything without a rule of its own",
  "script-src": "scripts",
  "script-src-elem": "script tags and files",
  "script-src-attr": "inline event handlers such as onclick",
  "style-src": "styles",
  "style-src-elem": "style tags and files",
  "style-src-attr": "inline style attributes",
  "img-src": "images",
  "font-src": "fonts",
  "connect-src": "requests made by scripts",
  "media-src": "audio and video",
  "object-src": "plugins and embedded objects",
  "frame-src": "pages shown in frames",
  "child-src": "frames and workers",
  "worker-src": "workers",
  "manifest-src": "the web app manifest",
  "fenced-frame-src": "fenced frames",
  "prefetch-src": "prefetching, no longer supported",
  "base-uri": "what a base tag may point to",
  "form-action": "where forms may be sent",
  "frame-ancestors": "which sites may frame this page",
  sandbox: "limits on the whole page",
  "upgrade-insecure-requests": "loads http files over https instead",
  "block-all-mixed-content": "no longer used, browsers do this themselves",
  "require-trusted-types-for": "scripts must build html through trusted types",
  "trusted-types": "which trusted types policies may exist",
  "require-sri-for": "never shipped in browsers",
  "plugin-types": "removed from browsers",
  referrer: "removed from browsers",
  "reflected-xss": "removed from browsers",
  "navigate-to": "never shipped in browsers",
  "report-uri": "where violations are reported",
  "report-to": "where violations are reported",
}

const REPORTING = new Set(["report-uri", "report-to"])
// html: a meta tag may not carry these
const HEADER_ONLY = new Set(["frame-ancestors", "report-uri", "sandbox"])

export function parsePolicies(
  values: readonly string[],
  from: CspPolicy["from"] = "header"
): CspPolicy[] {
  return values
    .flatMap((value) => value.split(","))
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => {
      const directives: CspDirective[] = []
      const repeated: string[] = []
      for (const part of text.split(";")) {
        const [name, ...sources] = part.trim().split(/\s+/)
        if (!name) continue
        const key = name.toLowerCase()
        if (from === "page" && HEADER_ONLY.has(key)) continue
        if (directives.some((directive) => directive.name === key)) repeated.push(key)
        else directives.push({ name: key, sources })
      }
      return { from, text, directives, repeated }
    })
}

// policies a page sets on itself, read from the start of its html
export function metaPolicies(html: string): string[] {
  return [...html.replace(/<!--[\s\S]*?(?:-->|$)/g, "").matchAll(/<meta\b[^>]*>/gi)].flatMap(
    ([tag]) => {
      if (!/http-equiv\s*=\s*["']?content-security-policy["'\s>]/i.test(tag)) return []
      const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
      const text = content?.[1] ?? content?.[2]
      return text
        ? [text.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&")]
        : []
    }
  )
}

export const enforcesSomething = (policy: CspPolicy): boolean =>
  policy.directives.some((directive) => !REPORTING.has(directive.name))

const FALLBACK: Record<string, string[]> = {
  "script-src-elem": ["script-src-elem", "script-src", "default-src"],
  "script-src-attr": ["script-src-attr", "script-src", "default-src"],
  "script-src": ["script-src", "default-src"],
  "style-src": ["style-src", "default-src"],
  "object-src": ["object-src", "default-src"],
}

// null when nothing restricts it; an empty list means 'none'
export function sourcesFor(policy: CspPolicy, name: string): string[] | null {
  for (const candidate of FALLBACK[name] ?? [name]) {
    const found = policy.directives.find((directive) => directive.name === candidate)
    if (found) return found.sources.map((source) => source.toLowerCase())
  }
  return null
}

const isNonceOrHash = (source: string) => /^'(?:nonce|sha256|sha384|sha512)-/.test(source)
const BROAD = new Set([
  "*",
  "http:",
  "https:",
  "ftp:",
  "http://*",
  "https://*",
  "http://*.*",
  "https://*.*",
])

// csp level 3: a nonce or hash switches unsafe-inline off, and strict-dynamic switches hosts off
function liveScriptSources(sources: string[]): string[] {
  const trusted = sources.some(isNonceOrHash)
  const dynamic = trusted && sources.includes("'strict-dynamic'")
  return sources.filter((source) => {
    if (trusted && source === "'unsafe-inline'") return false
    return !dynamic || (source.startsWith("'") && source !== "'self'")
  })
}

// ---- points, as mdn http observatory gives them (algorithm 6)

export interface CspScore {
  points: number
  says: string
}

function weaknessesOf(policy: CspPolicy, https: boolean) {
  const any = ["*"]
  const has = (name: string) => policy.directives.some((directive) => directive.name === name)
  const listed = sourcesFor(policy, "script-src") ?? any
  const script = liveScriptSources(listed)
  // observatory reads default-src once, so what strict-dynamic drops there is dropped for all three
  const other = (name: string) =>
    has(name) || has("script-src") ? (sourcesFor(policy, name) ?? any) : script
  const style = other("style-src")
  const passive = new Set(["img-src", "media-src"])
  const active = policy.directives
    .filter(({ name }) => !passive.has(name) && name !== "script-src" && !REPORTING.has(name))
    .flatMap(({ sources }) => sources.map((source) => source.toLowerCase()))
  const images = [...passive].flatMap(
    (name) => sourcesFor(policy, name) ?? sourcesFor(policy, "default-src") ?? []
  )
  const broad = (sources: string[]) => sources.some((source) => BROAD.has(source))
  const insecure = (sources: string[]) => https && sources.some((s) => /^(?:http|ftp):/.test(s))
  const start = policy.directives.find(({ name }) => name === "default-src")?.sources ?? []
  return {
    repeated: policy.repeated.some((name) => !REPORTING.has(name)),
    stuck: listed.includes("'strict-dynamic'") && !listed.some(isNonceOrHash),
    inlineScript: script.includes("'unsafe-inline'"),
    dataScript: script.includes("data:"),
    anyScript: broad(script),
    anyPlugin: broad(other("object-src")),
    plainHttp: insecure([...active, ...script]),
    evals: [...script, ...style].includes("'unsafe-eval'"),
    plainImages: insecure(images),
    looseStyle:
      broad(style) ||
      style.includes("data:") ||
      (style.includes("'unsafe-inline'") && !style.some(isNonceOrHash)),
    closed: start.length === 1 && start[0].toLowerCase() === "'none'",
  }
}

// a file has to pass every policy, so a weakness counts only when all of them share it
export function scoreCsp(policies: readonly CspPolicy[], https = true): CspScore {
  const found = policies.map((policy) => weaknessesOf(policy, https))
  const shared = (name: keyof (typeof found)[number]) => found.every((policy) => policy[name])
  if (found.some(({ repeated }) => repeated)) {
    return { points: -25, says: "the same directive appears twice, which Observatory rejects" }
  }
  if (shared("stuck")) {
    return { points: -25, says: "'strict-dynamic' has no nonce or hash to start from" }
  }
  if ((["inlineScript", "dataScript", "anyScript", "anyPlugin"] as const).some(shared)) {
    return { points: -20, says: "scripts or plugins are not really restricted" }
  }
  if (shared("plainHttp")) return { points: -20, says: "files may load over plain http" }
  if (shared("evals")) return { points: -10, says: "'unsafe-eval' lets text run as code" }
  if (shared("plainImages")) {
    return { points: -10, says: "images or media may load over plain http" }
  }
  if (shared("looseStyle")) {
    return { points: 0, says: "scripts are restricted, inline styles are not" }
  }
  return found.some(({ closed }) => closed)
    ? { points: 10, says: "nothing loads unless it is listed" }
    : { points: 5, says: "scripts are restricted to listed sources" }
}

// ---- what is wrong with it

const ANGULAR = "hosts old AngularJS versions that run code from the page"
const JSONP = "has addresses that echo a function name back as script"
const ANY_PACKAGE = "serves any npm package"
const UPLOADS = "lets anyone upload files"

// mostly from google's csp evaluator, with the path the problem sits at
const HOLES: Record<string, [reason: string, path: string]> = {
  "accounts.google.com": [JSONP, "/o/oauth2/revoke"],
  "ajax.googleapis.com": [ANGULAR, "/ajax/libs/angularjs/"],
  "cdn.jsdelivr.net": [ANY_PACKAGE, "/npm/angular@1/"],
  "cdn.skypack.dev": [ANY_PACKAGE, "/angular@1/"],
  "cdnjs.cloudflare.com": [ANGULAR, "/ajax/libs/angular.js/"],
  "cse.google.com": [JSONP, "/api/"],
  "esm.sh": [ANY_PACKAGE, "/angular@1/"],
  "googleads.g.doubleclick.net": [JSONP, "/pagead/conversion/"],
  "graph.facebook.com": [JSONP, "/1/"],
  "maps.googleapis.com": [JSONP, "/maps/api/js/"],
  "mc.yandex.ru": [JSONP, "/watch/"],
  "pagead2.googlesyndication.com": [JSONP, "/relatedsearch"],
  "rawcdn.githack.com": ["serves any GitHub file", "/any/"],
  "s3.amazonaws.com": [UPLOADS, "/any/"],
  "securepubads.g.doubleclick.net": [JSONP, "/gampad/ads"],
  "ssl.google-analytics.com": [JSONP, "/gtm/js"],
  "storage.googleapis.com": [UPLOADS, "/any/"],
  "translate.googleapis.com": [JSONP, "/translate_a/l"],
  "unpkg.com": [ANY_PACKAGE, "/angular@1/"],
  "vimeo.com": [JSONP, "/api/oembed.json/"],
  "www.facebook.com": [JSONP, "/restserver.php"],
  "www.google-analytics.com": [JSONP, "/gtm/js"],
  "www.google.com": [JSONP, "/tools/feedback/"],
  "www.googleadservices.com": [JSONP, "/pagead/conversion/"],
  "www.googleapis.com": [JSONP, "/freebase/v1/"],
  "www.googletagmanager.com": [JSONP, "/gtm/js"],
  "www.gstatic.com": [ANGULAR, "/fsn/"],
  "www.youtube.com": [JSONP, "/profile_style"],
  "yandex.st": [ANGULAR, "/angularjs/"],
  "yastatic.net": [ANGULAR, "/angularjs/"],
}

const OPEN_HOSTING =
  /^\*\.(?:amazonaws\.com|cloudfront\.net|azureedge\.net|blob\.core\.windows\.net|github\.io|githubusercontent\.com|gitlab\.io|vercel\.app|netlify\.app|pages\.dev|workers\.dev|r2\.dev|web\.app|firebaseapp\.com|herokuapp\.com|surge\.sh|glitch\.me)$/

function holeIn(source: string): string | null {
  const match = /^(?:[a-z][a-z\d+.-]*:\/\/)?((?:\*\.)?[a-z\d.-]+)(?::[\d*]+)?(\/.*)?$/.exec(source)
  if (!match) return null
  const [, host, path] = match
  // a full file path pins the source to that file
  if (path && !path.endsWith("/")) return null
  if (OPEN_HOSTING.test(host)) return "covers sites and files anyone can publish"
  const reaches = (name: string) => HOLES[name][1].startsWith(path ?? "/")
  if (!host.startsWith("*.")) return host in HOLES && reaches(host) ? HOLES[host][0] : null
  const covered = Object.keys(HOLES).find((name) => name.endsWith(host.slice(1)) && reaches(name))
  return covered ? `covers ${covered}, which ${HOLES[covered][0]}` : null
}

const KEYWORDS = new Set([
  "self",
  "none",
  "unsafe-inline",
  "unsafe-eval",
  "unsafe-hashes",
  "strict-dynamic",
  "wasm-unsafe-eval",
  "report-sample",
])

const SOURCE = "Content Security Policy Level 3"

export function cspFindings(policies: readonly CspPolicy[], https = true): Finding[] {
  const active = policies.filter(enforcesSomething)
  if (active.length === 0) return []
  const findings: Finding[] = []
  // a hole counts only when no other policy closes it
  const all = (test: (policy: CspPolicy) => boolean) => active.every(test)
  const add = (finding: Finding) => findings.push({ source: SOURCE, ...finding })

  const script = (policy: CspPolicy) => {
    const sources = sourcesFor(policy, "script-src-elem")
    return sources && liveScriptSources(sources)
  }
  const lineFor = (names: string[]) =>
    active
      .flatMap((policy) => policy.directives.filter(({ name }) => names.includes(name)))
      .map(({ name, sources }) => `${name} ${sources.join(" ")}`.slice(0, 300))
      .slice(0, 2)
      .join("; ")
  const scriptLine = lineFor(["script-src-elem", "script-src"]) || lineFor(["default-src"])

  if (all((policy) => script(policy) === null)) {
    add({
      id: "csp-no-script",
      severity: "risk",
      title: "The policy does not restrict scripts at all",
      why: "With neither script-src nor default-src, script from any address still runs.",
      fix: "script-src 'self'",
    })
  } else {
    // null means the policy leaves it open, which only matters when no other policy closes it
    const inline = (name: string) =>
      all((policy) => {
        const sources = sourcesFor(policy, name)
        return sources === null || liveScriptSources(sources).includes("'unsafe-inline'")
      })
    if (inline("script-src-elem")) {
      add({
        id: "csp-unsafe-inline",
        severity: "risk",
        title: "'unsafe-inline' lets injected script run",
        evidence: scriptLine,
        why: "This is the attack a policy exists to stop. Give each inline script a nonce or a hash, then drop it.",
        fix: "script-src 'self' 'nonce-RANDOM_PER_RESPONSE'",
      })
    } else if (inline("script-src-attr")) {
      add({
        id: "csp-inline-handlers",
        severity: "risk",
        title: "Handlers such as onclick and onerror can still run injected script",
        evidence: lineFor(["script-src-attr", "script-src-elem"]),
        why: "An injected image tag with an onerror attribute is enough, whatever the rule for script tags says.",
        fix: "script-src-attr 'none'",
      })
    }
    const broad = (policy: CspPolicy) =>
      script(policy)?.filter((source) => BROAD.has(source) || source === "data:") ?? ["*"]
    if (all((policy) => broad(policy).length > 0)) {
      add({
        id: "csp-wildcard",
        severity: "risk",
        title: `Scripts may load from ${broad(active[0]).includes("data:") && broad(active[0]).length === 1 ? "data: addresses" : "any site"}`,
        evidence: scriptLine,
        why: "Anyone who can inject a script tag can point it at their own server.",
      })
    }
    // eval is ruled by script-src, never by script-src-elem
    const evals = active.map((policy) =>
      sourcesFor(policy, "script-src")?.includes("'unsafe-eval'")
    )
    if (evals.includes(true) && !evals.includes(false)) {
      add({
        id: "csp-unsafe-eval",
        severity: "improve",
        title: "'unsafe-eval' lets text run as code",
        evidence: scriptLine,
        why: "It is only needed by code that calls eval. For WebAssembly alone, 'wasm-unsafe-eval' is enough.",
      })
    }
    const holes = active.map((policy) =>
      (script(policy) ?? []).flatMap((source) => {
        const reason = holeIn(source)
        return reason ? [{ source, reason }] : []
      })
    )
    if (holes.every((list) => list.length > 0)) {
      const [first] = holes
      add({
        id: "csp-bypass",
        severity: "risk",
        title:
          first.length === 1
            ? `Allowing ${first[0].source} lets an attacker around the policy`
            : `${first.length} allowed script hosts let an attacker around the policy`,
        evidence: first.map(({ source }) => source).join(" "),
        why: `${first
          .slice(0, 3)
          .map(({ source, reason }) => `${source} ${reason}`)
          .join("; ")}. Use nonces with 'strict-dynamic', or name the exact file.`,
      })
    }
    const lost = active.find((policy) => {
      const sources = sourcesFor(policy, "script-src") ?? []
      return sources.includes("'strict-dynamic'") && !sources.some(isNonceOrHash)
    })
    if (lost) {
      add({
        id: "csp-strict-dynamic",
        severity: "broken",
        title: "'strict-dynamic' has no nonce or hash, so no script can load",
        evidence: scriptLine,
        why: "It makes browsers ignore every host in the list and trust only scripts with a nonce or hash.",
      })
    }
  }

  const open = (name: string) =>
    all((policy) => (sourcesFor(policy, name) ?? ["*"]).some((source) => BROAD.has(source)))
  if (open("object-src")) {
    add({
      id: "csp-object",
      severity: "improve",
      title: "Plugins and embedded objects are not restricted",
      why: "object and embed tags can load content from anywhere. Almost no site needs them.",
      fix: "object-src 'none'",
    })
  }
  if (open("base-uri")) {
    const nonced = active.some((policy) => sourcesFor(policy, "script-src")?.some(isNonceOrHash))
    add({
      id: "csp-base",
      severity: nonced ? "risk" : "improve",
      title: "An injected base tag could redirect every relative script",
      why: nonced
        ? "Nothing limits base-uri, and scripts with a valid nonce would load from the attacker's address."
        : "Nothing limits base-uri, and it does not fall back to default-src.",
      fix: "base-uri 'self'",
    })
  }
  if (open("form-action")) {
    add({
      id: "csp-form",
      severity: "improve",
      title: "Forms may be sent to any site",
      why: "Nothing limits form-action, and it does not fall back to default-src. An injected form can collect passwords for someone else.",
      fix: "form-action 'self'",
    })
  }

  const plain = active.flatMap((policy) =>
    policy.directives
      .filter(({ name }) => !REPORTING.has(name))
      .flatMap(({ name, sources }) =>
        sources.filter((source) => /^http:/i.test(source)).map((source) => `${name} ${source}`)
      )
  )
  if (https && plain.length > 0) {
    add({
      id: "csp-http",
      severity: "improve",
      title: "The policy allows files over plain http",
      evidence: [...new Set(plain)].slice(0, 6).join("; "),
      why: "Anyone on the path can replace a file that travels unencrypted.",
    })
  }

  const typos = active.flatMap((policy) =>
    policy.directives.map(({ name }) => name).filter((name) => !(name in DIRECTIVES))
  )
  if (typos.length > 0) {
    add({
      id: "csp-unknown",
      severity: "broken",
      title: "Browsers ignore directives they do not know",
      evidence: [...new Set(typos)].join(", "),
      why: "Check the spelling. A missing semicolon also turns one directive into the sources of another.",
    })
  }
  const unquoted = active.flatMap((policy) =>
    policy.directives.flatMap(({ name, sources }) =>
      name === "sandbox" || name === "trusted-types" || REPORTING.has(name)
        ? []
        : sources
            .filter(
              (source) =>
                KEYWORDS.has(source.toLowerCase()) || /^(?:nonce|sha(?:256|384|512))-/i.test(source)
            )
            .map((source) => `${name} ${source}`)
    )
  )
  if (unquoted.length > 0) {
    add({
      id: "csp-unquoted",
      severity: "broken",
      title: "Keywords without quotes are read as host names",
      evidence: [...new Set(unquoted)].join("; "),
      why: "self, none, unsafe-inline, nonces and hashes only work inside single quotes.",
    })
  }
  const mixed = active.flatMap((policy) =>
    policy.directives
      .filter(({ sources }) => sources.length > 1 && sources.some((s) => /^'none'$/i.test(s)))
      .map(({ name }) => name)
  )
  if (mixed.length > 0) {
    add({
      id: "csp-none",
      severity: "broken",
      title: "'none' is ignored when anything stands beside it",
      evidence: [...new Set(mixed)].join(", "),
    })
  }
  const repeated = active.flatMap((policy) => policy.repeated)
  if (repeated.length > 0) {
    add({
      id: "csp-repeated",
      severity: "broken",
      title: "A repeated directive has no effect",
      evidence: [...new Set(repeated)].join(", "),
      why: "Browsers use the first copy and drop the rest. MDN Observatory rejects the whole policy for it.",
    })
  }
  return findings
}
