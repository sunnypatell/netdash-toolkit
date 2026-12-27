import { cached } from "@/lib/net/cache"
import { NetError, getJson, isAbort } from "@/lib/net/request"
import { refang } from "@/lib/net/target"

const NVD_API = "https://services.nvd.nist.gov/rest/json"
const EPSS_API = "https://api.first.org/data/v1/epss"
// both serve the same cve 5 record: the program itself, then a mirror of it
const RECORD_APIS = [
  { name: "CVE Program", base: "https://cveawg.mitre.org/api/cve/" },
  { name: "CIRCL", base: "https://cve.circl.lu/api/cve/" },
] as const

const HOUR = 60 * 60_000
// nvd builds an uncached answer in up to 20 s
const NVD_TIMEOUT = 45_000

export type CvssSeverity = "critical" | "high" | "medium" | "low" | "none"

export interface CvssScore {
  version: string
  score: number
  severity: CvssSeverity
  vector: string
  // who scored it: NVD, the vendor's own domain, CISA
  source: string
}

export type ReferenceKind = "exploit" | "patch" | "vendor" | "other"

export interface CveReference {
  url: string
  kind: ReferenceKind
  tags: string[]
}

export interface AffectedProduct {
  name: string
  versions: string[]
}

export interface KnownExploited {
  added: string | null
  due: string | null
  action: string | null
}

export interface CveRecord {
  id: string
  state: "published" | "rejected"
  // nvd has not done its own analysis, and may never, so scores and versions may be missing
  awaiting: boolean
  title: string | null
  description: string
  published: string | null
  modified: string | null
  score: CvssScore | null
  scores: CvssScore[]
  // null: not in cisa's catalogue. "unknown": the source that answered cannot tell
  exploited: KnownExploited | null | "unknown"
  affected: AffectedProduct[]
  weaknesses: string[]
  references: CveReference[]
  source: string
}

export interface Epss {
  // 0 to 1
  probability: number
  percentile: number
  date: string
}

// "CVE-2021-44228", "cve 2021 44228", the odd dashes word processors put in, and an id cut by a line end
export function extractCveIds(text: string): string[] {
  const normal = refang(text).replace(/[‐‑‒–—−_]/g, "-")
  const found = [...normal.matchAll(/cve[-\s]?(\d{4})(?:-\s*|\s)(\d{4,})/gi)].map(
    ([, year, number]) => `CVE-${year}-${number}`
  )
  const bare = /^\s*(\d{4})-(\d{4,})\s*$/.exec(normal)
  if (found.length === 0 && bare) found.push(`CVE-${bare[1]}-${bare[2]}`)
  return [...new Set(found)]
}

export function severityOf(score: number, version = "3.1"): CvssSeverity {
  if (score === 0) return "none"
  if (score < 4) return "low"
  if (score < 7) return "medium"
  // cvss 2 stops at high
  return score < 9 || version === "2.0" ? "high" : "critical"
}

interface NvdMetric {
  source: string
  type: string
  cvssData: { version: string; vectorString: string; baseScore: number }
}

interface CpeMatch {
  vulnerable: boolean
  criteria: string
  versionStartIncluding?: string
  versionStartExcluding?: string
  versionEndIncluding?: string
  versionEndExcluding?: string
}

interface CnaVersion {
  version?: string
  lessThan?: string
  lessThanOrEqual?: string
  status?: string
  changes?: { at: string; status: string }[]
}

interface CnaAffected {
  vendor?: string
  product?: string
  packageName?: string
  versions?: CnaVersion[]
  defaultStatus?: string
}

export interface NvdCve {
  id: string
  published: string
  lastModified: string
  vulnStatus: string
  descriptions: { lang: string; value: string }[]
  metrics?: Record<string, unknown[]>
  cisaExploitAdd?: string
  cisaActionDue?: string
  cisaRequiredAction?: string
  cisaVulnerabilityName?: string
  weaknesses?: { description: { lang: string; value: string }[] }[]
  configurations?: { nodes: { cpeMatch: CpeMatch[] }[] }[]
  affected?: { affectedData: CnaAffected[] }[]
  references?: { url: string; tags?: string[] }[]
}

const CISA_SCORER = "134c704f-9b21-4f2e-91b3-4a467353bcc0"

function scorer(source: string): string {
  if (source === "nvd@nist.gov") return "NVD"
  if (source === CISA_SCORER) return "CISA"
  // some organisations are listed under a bare uuid
  if (/^[0-9a-f-]{36}$/i.test(source)) return "the reporter"
  return source.split("@").pop() ?? source
}

// 3.1 first, as most records have it and 4.0 is too rare to compare with; nvd leads within a version
const VERSION_ORDER = ["3.1", "3.0", "4.0", "2.0"]

function rankScores(scores: readonly CvssScore[]): CvssScore[] {
  const order = (score: CvssScore) =>
    VERSION_ORDER.indexOf(score.version) * 2 + (score.source === "NVD" ? 0 : 1)
  return [...scores].sort((a, b) => order(a) - order(b))
}

function nvdScores(metrics: NvdCve["metrics"] = {}): CvssScore[] {
  const scores = Object.entries(metrics).flatMap(([key, entries]) =>
    key.startsWith("cvssMetric")
      ? (entries as NvdMetric[]).map(({ source, cvssData }) => ({
          version: cvssData.version,
          score: cvssData.baseScore,
          severity: severityOf(cvssData.baseScore, cvssData.version),
          vector: cvssData.vectorString,
          source: scorer(source),
        }))
      : []
  )
  return rankScores(scores)
}

// a colon inside a name is escaped
const splitCpe = (cpe: string) => cpe.split(/(?<!\\):/)
const cpeParts = (cpe: string) =>
  splitCpe(cpe).map((part) => part.replace(/\\(.)/g, "$1").replaceAll("_", " "))

const isAny = (part: string | undefined) => !part || part === "*" || part === "-"

function productName(vendor: string, product: string): string {
  return product.toLowerCase().includes(vendor.toLowerCase()) ? product : `${vendor} ${product}`
}

// nvd escapes some range ends as it does names: 11.5\\(1\\)
const unescaped = (text: string | undefined) => text?.replace(/\\(.)/g, "$1")

function versionText(match: CpeMatch, exact: string | undefined, update: string | undefined) {
  const from = unescaped(match.versionStartIncluding ?? match.versionStartExcluding)
  const after = match.versionStartExcluding ? "after " : ""
  const until = unescaped(match.versionEndExcluding)
  const last = unescaped(match.versionEndIncluding)
  if (from && until) return `${after || "from "}${from}, before ${until}`
  if (from && last) return after ? `${after}${from}, up to ${last}` : `${from} to ${last}`
  if (until) return `before ${until}`
  if (last) return `up to ${last}`
  if (from) return after ? `${after}${from}` : `${from} and later`
  // windows 7 has no version of its own there, only a service pack
  return [exact, update].filter((part) => !isAny(part)).join(" ") || "all versions"
}

const byVersion = new Intl.Collator("en", { numeric: true })

function group(pairs: readonly (readonly [string, string])[]): AffectedProduct[] {
  const products = new Map<string, Set<string>>()
  for (const [name, version] of pairs) {
    const versions = products.get(name) ?? new Set<string>()
    products.set(name, versions.add(version))
  }
  return [...products].map(([name, versions]) => ({
    name,
    versions: [...versions].sort((a, b) =>
      byVersion.compare(a.replace(/^\D+/, ""), b.replace(/^\D+/, ""))
    ),
  }))
}

function cpeAffected(configurations: NvdCve["configurations"] = []): AffectedProduct[] {
  return group(
    configurations.flatMap(({ nodes }) =>
      nodes.flatMap(({ cpeMatch }) =>
        cpeMatch
          .filter((match) => match.vulnerable)
          .map((match) => {
            const [, , , vendor, product, version, update] = cpeParts(match.criteria)
            return [productName(vendor, product), versionText(match, version, update)] as const
          })
      )
    )
  )
}

const isPlaceholder = (text: string | undefined) =>
  !text || /^(?:n\/a|unspecified|unknown|\*|-)$/i.test(text)

const either = new Intl.ListFormat("en", { type: "disjunction" })

function cnaVersion({ version, lessThan, lessThanOrEqual, status, changes }: CnaVersion): string {
  const from = isPlaceholder(version) || version === "0" ? null : version
  if (lessThan && !lessThan.endsWith("*")) {
    return from ? `from ${from}, before ${lessThan}` : `before ${lessThan}`
  }
  if (lessThanOrEqual && !lessThanOrEqual.endsWith("*")) {
    return from ? `${from} to ${lessThanOrEqual}` : `up to ${lessThanOrEqual}`
  }
  const end = lessThan ?? lessThanOrEqual
  if (!end) return from ?? "versions not stated"
  // a range without an end says where it was fixed in a list beside it
  const fixes = (changes ?? []).filter((change) => change.status === "unaffected")
  const fixed =
    status === "affected" && fixes.length > 0
      ? `, fixed in ${either.format(fixes.map(({ at }) => at))}`
      : ""
  // "1.*" is the whole 1.x branch; other patterns, such as "log4j-core*", are no version
  if (/^v?\d/i.test(end)) return `${from ? `${from} to` : "up to"} ${end}${fixed}`
  return `${from ? `${from} and later` : "all versions"}${fixed}`
}

const endsSomewhere = ({ lessThan, lessThanOrEqual, status, changes = [] }: CnaVersion) =>
  status === "affected" &&
  (/\d/.test(lessThan ?? lessThanOrEqual ?? "") ||
    changes.some((change) => change.status === "unaffected"))

function cnaAffected(entries: readonly CnaAffected[] = []): AffectedProduct[] {
  return group(
    entries.flatMap(({ vendor, product, packageName, versions = [], defaultStatus }) => {
      const named = isPlaceholder(product) ? packageName : product
      if (isPlaceholder(named)) return []
      const name = isPlaceholder(vendor) ? named! : productName(vendor!, named!)
      const inState = (status: string) =>
        versions.filter((version) => version.status === status).map(cnaVersion)
      // here the record lists what is safe, and everything it leaves out is affected
      const safe = defaultStatus === "affected" ? inState("unaffected") : []
      if (safe.length > 0) return [[name, `all except ${safe.join(", ")}`] as const]
      // some list what is affected and where that ends instead, which says more than the default
      if (defaultStatus !== "affected" || versions.some(endsSomewhere)) {
        return inState("affected").map((version) => [name, version] as const)
      }
      return [[name, "all versions"] as const]
    })
  )
}

// a record can list a hundred products that bundle the broken one; the ones it talks about lead
function byRelevance(affected: AffectedProduct[], text: string): AffectedProduct[] {
  const about = text.toLowerCase()
  const share = (name: string) => {
    const words = name.toLowerCase().split(/\s+/)
    const said = words.filter((word) => word.length > 2 && about.includes(word)).length
    // one common word, such as control or services, is a coincidence
    return said / words.length < 0.5 ? 0 : said / words.length
  }
  return [...affected].sort((a, b) => share(b.name) - share(a.name))
}

function referenceKind(tags: readonly string[]): ReferenceKind {
  const text = tags.join(" ").toLowerCase().replaceAll("-", " ")
  if (/broken link|not applicable/.test(text)) return "other"
  if (/\bexploit\b/.test(text)) return "exploit"
  if (/\bpatch\b/.test(text)) return "patch"
  if (/vendor advisory/.test(text) && !/third party/.test(text)) return "vendor"
  return "other"
}

function toReferences(entries: readonly { url: string; tags?: string[] }[] = []): CveReference[] {
  const seen = new Map<string, string[]>()
  for (const { url, tags = [] } of entries) {
    // a link someone else wrote: only ones a browser opens as a page
    if (!/^https?:\/\//i.test(url)) continue
    const known = seen.get(url) ?? []
    seen.set(url, [...new Set([...known, ...tags.filter((tag) => !tag.startsWith("x_"))])])
  }
  return [...seen].map(([url, tags]) => ({ url, tags, kind: referenceKind(tags) }))
}

const english = (texts: readonly { lang: string; value: string }[] = []) =>
  (texts.find((text) => text.lang.toLowerCase().startsWith("en")) ?? texts[0])?.value.trim() ?? ""

const day = (date: string | undefined) => date?.slice(0, 10) ?? null

export function fromNvd(cve: NvdCve): CveRecord {
  const scores = nvdScores(cve.metrics)
  const configured = cpeAffected(cve.configurations)
  const weaknesses = (cve.weaknesses ?? []).flatMap((weakness) =>
    weakness.description.map((item) => item.value).filter((value) => /^CWE-\d+$/.test(value))
  )
  return {
    id: cve.id,
    state: cve.vulnStatus === "Rejected" ? "rejected" : "published",
    awaiting: !/^(?:Analyzed|Modified|Rejected)$/i.test(cve.vulnStatus),
    title: cve.cisaVulnerabilityName ?? null,
    description: english(cve.descriptions),
    published: day(cve.published),
    modified: day(cve.lastModified),
    score: scores[0] ?? null,
    scores,
    exploited: cve.cisaExploitAdd
      ? {
          added: cve.cisaExploitAdd,
          due: cve.cisaActionDue ?? null,
          action: cve.cisaRequiredAction ?? null,
        }
      : null,
    affected: byRelevance(
      configured.length > 0
        ? configured
        : cnaAffected((cve.affected ?? []).flatMap((item) => item.affectedData)),
      `${cve.cisaVulnerabilityName ?? ""} ${english(cve.descriptions)}`
    ),
    weaknesses: [...new Set(weaknesses)],
    references: toReferences(cve.references),
    source: "NVD",
  }
}

interface RecordScore {
  version: string
  baseScore: number
  vectorString: string
}

interface RecordContainer {
  title?: string
  descriptions?: { lang: string; value: string }[]
  rejectedReasons?: { lang: string; value: string }[]
  affected?: CnaAffected[]
  references?: { url: string; tags?: string[] }[]
  metrics?: Record<string, unknown>[]
  problemTypes?: { descriptions: { cweId?: string }[] }[]
  providerMetadata?: { shortName?: string }
}

export interface CveProgramRecord {
  cveMetadata: { cveId: string; state: string; datePublished?: string; dateUpdated?: string }
  containers: { cna: RecordContainer; adp?: RecordContainer[] }
}

function recordScores(container: RecordContainer): CvssScore[] {
  const name = container.providerMetadata?.shortName ?? "the reporter"
  return (container.metrics ?? []).flatMap((metric) =>
    Object.entries(metric).flatMap(([key, value]) => {
      if (!key.startsWith("cvss")) return []
      const { version, baseScore, vectorString } = value as RecordScore
      return [
        {
          version,
          score: baseScore,
          severity: severityOf(baseScore, version),
          vector: vectorString,
          source: name === "CISA-ADP" ? "CISA" : name.replaceAll("_", " "),
        },
      ]
    })
  )
}

const KEV_PAGE = "known-exploited-vulnerabilities-catalog"

function recordExploited(adp: readonly RecordContainer[]): CveRecord["exploited"] {
  const cisa = adp.find((container) => container.providerMetadata?.shortName === "CISA-ADP")
  if (!cisa) return "unknown"
  for (const metric of cisa.metrics ?? []) {
    const other = metric.other as { type?: string; content?: { dateAdded?: string } } | undefined
    if (other?.type === "kev") {
      return { added: other.content?.dateAdded ?? null, due: null, action: null }
    }
  }
  return cisa.references?.some((reference) => reference.url.includes(KEV_PAGE))
    ? { added: null, due: null, action: null }
    : null
}

export function fromCveProgram(record: CveProgramRecord, source: string): CveRecord {
  const { cna, adp = [] } = record.containers
  const { cveId, state, datePublished, dateUpdated } = record.cveMetadata
  const containers = [cna, ...adp]
  const scores = rankScores(containers.flatMap(recordScores))
  const weaknesses = containers.flatMap((container) =>
    (container.problemTypes ?? []).flatMap((type) =>
      type.descriptions.flatMap((item) => (item.cweId ? [item.cweId] : []))
    )
  )
  return {
    id: cveId,
    state: state === "REJECTED" ? "rejected" : "published",
    awaiting: false,
    title: cna.title ?? null,
    description: english(cna.descriptions ?? cna.rejectedReasons),
    published: day(datePublished),
    modified: day(dateUpdated),
    score: scores[0] ?? null,
    scores,
    exploited: recordExploited(adp),
    affected: cnaAffected(
      cna.affected ?? adp.find((container) => container.affected)?.affected ?? []
    ),
    weaknesses: [...new Set(weaknesses)],
    references: toReferences(containers.flatMap((container) => container.references ?? [])),
    source,
  }
}

interface NvdPage {
  totalResults: number
  vulnerabilities: { cve: NvdCve }[]
}

const chunk = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  )

interface CvePage {
  records: CveRecord[]
  // how many match, which can be more than one page holds
  total: number
}

function nvdPage(query: string, signal: AbortSignal): Promise<CvePage> {
  return cached(
    `nvd:${query}`,
    { ttlMs: HOUR },
    async (inner) => {
      const page = await getJson<NvdPage>(`${NVD_API}/cves/2.0?${query}`, {
        signal: inner,
        timeoutMs: NVD_TIMEOUT,
      })
      const records = page.vulnerabilities.map((item) => fromNvd(item.cve))
      return { records, total: page.totalResults }
    },
    signal
  )
}

// null when neither copy has the id
function programRecord(id: string, signal: AbortSignal): Promise<CveRecord | null> {
  return cached(
    `cve-record:${id}`,
    { ttlMs: HOUR },
    async (inner) => {
      let failure: unknown
      for (const { name, base } of RECORD_APIS) {
        try {
          const record = await getJson<CveProgramRecord | null>(base + id, { signal: inner })
          // circl answers an unknown id with an empty body and a 200
          if (record?.cveMetadata) return fromCveProgram(record, name)
          return null
        } catch (error) {
          if (isAbort(error)) throw error
          if (error instanceof NetError && error.kind === "not-found") return null
          failure = error
        }
      }
      throw failure
    },
    signal
  )
}

export interface CveBatch {
  records: CveRecord[]
  // no published record anywhere
  missing: string[]
  // not known either way: a service failed or the list was too long for the backup
  unchecked: string[]
}

// five requests of a hundred, which is what nvd allows in 30 seconds
export const ID_LIMIT = 500
export const BACKUP_LIMIT = 25
const BACKUP_AT_ONCE = 5

export async function fetchCves(ids: readonly string[], signal: AbortSignal): Promise<CveBatch> {
  const records = new Map<string, CveRecord>()
  let failure: unknown = null
  await Promise.all(
    chunk(ids, 100).map(async (group) => {
      try {
        const page = await nvdPage(`cveIds=${group.join(",")}`, signal)
        page.records.forEach((record) => records.set(record.id, record))
      } catch (error) {
        if (isAbort(error)) throw error
        failure = error
      }
    })
  )

  // nvd lags the cve program by hours to days, so what it lacks is asked for at the source
  const left = ids.filter((id) => !records.has(id))
  const missing: string[] = []
  const unchecked = left.slice(BACKUP_LIMIT)
  for (const group of chunk(left.slice(0, BACKUP_LIMIT), BACKUP_AT_ONCE)) {
    await Promise.all(
      group.map(async (id) => {
        try {
          const record = await programRecord(id, signal)
          if (record) records.set(id, record)
          else missing.push(id)
        } catch (error) {
          if (isAbort(error)) throw error
          failure ??= error
          unchecked.push(id)
        }
      })
    )
  }
  if (records.size === 0 && missing.length === 0 && failure) throw failure
  return { records: ids.flatMap((id) => records.get(id) ?? []), missing, unchecked }
}

interface EpssPage {
  data: { cve: string; epss: string; percentile: string; date: string }[]
}

export async function fetchEpss(
  ids: readonly string[],
  signal: AbortSignal
): Promise<Map<string, Epss>> {
  const pages = await Promise.all(
    chunk(ids, 100).map((group) =>
      cached(
        `epss:${group.join(",")}`,
        { ttlMs: HOUR },
        (inner) =>
          getJson<EpssPage>(`${EPSS_API}?cve=${group.join(",")}`, { signal: inner, retries: 1 }),
        signal
      )
    )
  )
  return new Map(
    pages.flatMap((page) =>
      page.data.map((row): [string, Epss] => [
        row.cve,
        {
          probability: Number(row.epss),
          percentile: Number(row.percentile),
          date: row.date,
        },
      ])
    )
  )
}

export interface CpeProduct {
  cpe: string
  title: string
}

interface CpePage {
  products: {
    cpe: { cpeName: string; deprecated: boolean; titles: { lang: string; title: string }[] }
  }[]
}

const CPE_FIELDS = 11

// the 2.3 name for one release, from the short form shodan writes or a 2.3 name with its tail cut
export function parseCpe(input: string): string | null {
  const text = input.trim()
  const fields = text.startsWith("cpe:2.3:")
    ? splitCpe(text.slice(8))
    : text.startsWith("cpe:/")
      ? text.slice(5).split(":")
      : null
  if (!fields || fields.length < 4 || !/^[aoh]$/.test(fields[0])) return null
  const [part, vendor, product, version, update, ...rest] = fields
  if (!vendor || !product || isAny(version)) return null
  // openssh writes 6.6.1p1, nvd files that as version 6.6.1 with update p1
  const [, plain = version, patch] = /^(\d+(?:\.\d+)+)(p\d+)$/.exec(version) ?? []
  const named = [part, vendor, product, plain, update || patch || "*", ...rest]
  return `cpe:2.3:${Array.from({ length: CPE_FIELDS }, (_, index) => named[index] || "*").join(":")}`
}

// every edition of that release
const cpeRelease = (cpe: string) => splitCpe(cpe).slice(0, 6).join(":")

export const shortCpe = (cpe: string): string => cpe.replace(/(?::\*)+$/, "")

export type CveQuery =
  | { kind: "ids"; ids: string[] }
  | { kind: "product"; search: string }
  | { kind: "invalid"; error: string }

export function readCveQuery(input: string): CveQuery {
  const ids = extractCveIds(input)
  if (ids.length > 0) return { kind: "ids", ids }
  const cpe = parseCpe(input)
  if (cpe)
    return { kind: "product", search: `cpeMatchString=${encodeURIComponent(cpeRelease(cpe))}` }

  const words = input
    .trim()
    // a server header or an ssh banner names its platform after the version
    .replace(/^SSH-\d\.\d+-|\s\([^)]*\)/gi, "")
    .replace(/(\d\S*)\s+(?:ubuntu|debian|raspbian|freebsd)-\S+/gi, "$1")
    // and a package its epoch and build: 1:8.9p1-3ubuntu0.6
    .replace(/(?:\b\d+:)?(\d+(?:\.\w+)+)[-+~](?:\d|r\d|deb)\S*/gi, "$1")
    .replace(/[/,]+|_(?=\d)/g, " ")
    .replace(/\bv(?=\d)/gi, "")
    .replace(/(\d+(?:\.\d+)+)p\d+\b/g, "$1")
    .split(/\s+/)
    .filter(Boolean)
  const named = words.some((word) => /[a-z]{2}/i.test(word))
  const versioned = words.some((word) => /^\d+(?:\.\w+)*(?:\(\w+\)\w*)?$/.test(word))
  if (named && versioned && words.length <= 6) {
    return { kind: "product", search: `keywordSearch=${encodeURIComponent(words.join(" "))}` }
  }
  return {
    kind: "invalid",
    error: named
      ? "No CVE id found. Enter one such as CVE-2021-44228, or a product with its version, such as nginx 1.18."
      : "Enter a CVE id, such as CVE-2021-44228.",
  }
}

// a pre-release only matters when it is all there is
const isPreview = (cpe: string) => /^(?:alpha|beta|rc|preview|dev)/i.test(cpeParts(cpe)[6] ?? "")

export function pickProducts(page: CpePage): CpeProduct[] {
  const current = page.products.map((item) => item.cpe).filter((cpe) => !cpe.deprecated)
  const released = current.filter((cpe) => !isPreview(cpe.cpeName))
  return (released.length > 0 ? released : current).map((cpe) => ({
    cpe: cpe.cpeName,
    title: cpe.titles.find((title) => title.lang === "en")?.title ?? cpe.cpeName,
  }))
}

export function findProducts(search: string, signal: AbortSignal): Promise<CpeProduct[]> {
  return cached(
    `cpe:${search}`,
    { ttlMs: HOUR },
    async (inner) =>
      pickProducts(
        await getJson<CpePage>(`${NVD_API}/cpes/2.0?${search}&resultsPerPage=60`, {
          signal: inner,
          timeoutMs: NVD_TIMEOUT,
        })
      ),
    signal
  )
}

const PRODUCT_PAGE = 500

// a linux kernel has thousands, so past one page only the ones known to be exploited come back
export async function cvesForProduct(cpe: string, signal: AbortSignal): Promise<CvePage> {
  const query = `cpeName=${encodeURIComponent(cpe)}&isVulnerable&resultsPerPage=${PRODUCT_PAGE}`
  const page = await nvdPage(query, signal)
  if (page.total <= page.records.length) return page
  const { records } = await nvdPage(`${query}&hasKev`, signal)
  return { records, total: page.total }
}

export const cvePage = (id: string): string => `https://nvd.nist.gov/vuln/detail/${id}`

export function compareCves(
  epss: ReadonlyMap<string, Epss>
): (a: CveRecord, b: CveRecord) => number {
  const known = (record: CveRecord) =>
    record.exploited !== null && record.exploited !== "unknown" ? 1 : 0
  const chance = (record: CveRecord) => epss.get(record.id)?.probability ?? -1
  return (a, b) =>
    known(b) - known(a) ||
    chance(b) - chance(a) ||
    (b.score?.score ?? -1) - (a.score?.score ?? -1) ||
    byVersion.compare(b.id, a.id)
}

export function formatChance(probability: number): string {
  const percent = probability * 100
  if (percent < 0.1) return "under 0.1%"
  if (percent > 99) return "over 99%"
  return percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`
}

export function formatPercentile(percentile: number): string {
  const share = Math.min(99, Math.floor(percentile * 100))
  return share < 1 ? "lower than almost every other CVE" : `higher than ${share}% of all CVEs`
}

const dates = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" })
export const formatDay = (date: string): string => dates.format(new Date(`${date}T00:00:00Z`))

const SEVERITY_WORD: Record<CvssSeverity, string> = {
  critical: "Critical",
  high: "High severity",
  medium: "Medium severity",
  low: "Low severity",
  none: "No impact",
}

export interface CveVerdict {
  lead: string
  rest: string
}

// epss is null when no estimate exists, and "unknown" when it could not be fetched
export function cveVerdict(record: CveRecord, epss: Epss | null | "unknown"): CveVerdict {
  if (record.state === "rejected") {
    return { lead: "Rejected.", rest: ` ${record.id} was withdrawn and should not be used.` }
  }
  const severity = record.score ? SEVERITY_WORD[record.score.severity] : "Not scored yet"
  const estimate = epss === "unknown" ? null : epss
  const chance = estimate ? formatChance(estimate.probability) : null

  if (record.exploited === "unknown") {
    return {
      lead: `${severity}.`,
      rest: ` Whether it is being exploited could not be checked${chance ? `; the estimated chance in the next 30 days is ${chance}` : ""}.`,
    }
  }
  if (record.exploited) {
    const since = record.exploited.added ? ` since ${formatDay(record.exploited.added)}` : ""
    return {
      lead: `${severity}, and exploited in the wild.`,
      rest: ` CISA has listed it as used in real attacks${since}. Fix it first.`,
    }
  }
  const quiet = " It is not on CISA's list of exploited vulnerabilities"
  if (!estimate) {
    const why =
      epss === "unknown"
        ? ". The exploitation estimate could not be fetched."
        : ", and has no exploitation estimate yet."
    return { lead: `${severity}.`, rest: quiet + why }
  }
  const outlook =
    estimate.probability >= 0.5
      ? { lead: "and likely to be attacked.", tail: ", but" }
      : estimate.probability >= 0.1
        ? { lead: "and more likely than most to be attacked.", tail: ", but" }
        : estimate.probability >= 0.01
          ? { lead: "with some chance of attack.", tail: ", and" }
          : { lead: "and unlikely to be attacked soon.", tail: ", and" }
  return {
    lead: `${severity}, ${outlook.lead}`,
    rest: `${quiet}${outlook.tail} the estimated chance of exploitation in the next 30 days is ${chance}.`,
  }
}

const REACH: Record<string, string> = {
  N: "over the network",
  A: "from the same local network",
  L: "from an account or program already on the machine",
  P: "with physical access",
}
const LOGIN: Record<string, string> = {
  N: "no login",
  L: "an ordinary account",
  H: "an administrator account",
}

// the cvss vector as two sentences; null for the old 2.0 letters
export function explainVector(vector: string): string | null {
  if (!/^CVSS:[34]/.test(vector)) return null
  const metric = Object.fromEntries(
    vector
      .split("/")
      .slice(1)
      .map((part) => part.split(":"))
  ) as Record<string, string>
  const reach = REACH[metric.AV]
  const login = LOGIN[metric.PR]
  if (!reach || !login) return null
  const alone = metric.UI === "N"
  // "local" is also how a booby-trapped document is scored, and there the attacker is not on the machine
  const need =
    metric.AV === "L" && !alone
      ? `An attacker has to get a user to open a file or run a program, and needs ${login} on the machine.`
      : `An attacker works ${reach} and needs ${login}; ${alone ? "nobody has to click anything" : "a user has to do something"}.`
  const hard =
    metric.AC === "H" || metric.AT === "P"
      ? " It depends on conditions the attacker does not control."
      : ""
  const level = (key: string) => metric[key] ?? metric[`V${key}`]
  const impacts = [
    { H: "read data", L: "read some data" }[level("C")],
    { H: "change data", L: "change some data" }[level("I")],
    { H: "take the service down", L: "slow or interrupt the service" }[level("A")],
  ].filter((what) => what !== undefined)
  const effect =
    impacts.length > 0
      ? ` Success lets them ${new Intl.ListFormat("en", { type: "conjunction", style: "long" }).format(impacts)}.`
      : ""
  return need + hard + effect
}

// 957 weakness names from mitre, loaded with the first record that has one
export async function weaknessNames(ids: readonly string[]): Promise<Map<string, string>> {
  const { default: names } = await import("@/lib/reference/cwe-names.json")
  const known: Record<string, string> = names
  return new Map(
    ids.flatMap((id): [string, string][] => {
      const name = known[id.replace("CWE-", "")]
      return name ? [[id, name]] : []
    })
  )
}

export interface CveAnswer {
  // set when the question was a product and version
  product?: CpeProduct
  // more than one product fits, so nothing was looked up yet
  choices?: CpeProduct[]
  // the product is known and its list is not here yet, so no records does not mean no cves
  awaitingList?: boolean
  records: CveRecord[]
  // how many nvd lists for the product, set when only the exploited ones are in records
  total?: number
  missing: string[]
  unchecked: string[]
  epss: ReadonlyMap<string, Epss> | "pending" | "unknown"
}

const NOTHING: CveAnswer = { records: [], missing: [], unchecked: [], epss: new Map() }

const noProduct = () =>
  new NetError(
    "not-found",
    "services.nvd.nist.gov",
    "NVD's product list has no such name and version. Check both, or search for the exact release, such as nginx 1.18.0."
  )

export async function lookUpCves(
  input: string,
  signal: AbortSignal,
  onUpdate: (partial: CveAnswer) => void
): Promise<CveAnswer> {
  const query = readCveQuery(input)
  if (query.kind === "invalid") throw new Error(query.error)

  if (query.kind === "product") {
    const products = await findProducts(query.search, signal)
    if (products.length === 0) throw noProduct()
    const wanted = parseCpe(input)
    const product =
      products.find((item) => item.cpe === wanted) ?? (products.length === 1 ? products[0] : null)
    if (!product) return { ...NOTHING, choices: products }
    onUpdate({ ...NOTHING, product, awaitingList: true, epss: "pending" })
    const { records, total } = await cvesForProduct(product.cpe, signal)
    const partial = total > records.length ? { total } : {}
    const answer: CveAnswer = { ...NOTHING, product, records, ...partial, epss: "pending" }
    onUpdate(answer)
    const ids = records.map((record) => record.id)
    return { ...answer, epss: await estimates(ids, signal) }
  }

  // both at once: the estimate usually lands long before nvd
  const pending = estimates(query.ids, signal)
  // reported through the await below, or not at all once the records have failed
  pending.catch(() => {})
  const batch = await fetchCves(query.ids, signal)
  const answer: CveAnswer = { ...NOTHING, ...batch, epss: "pending" }
  onUpdate(answer)
  return { ...answer, epss: await pending }
}

function estimates(ids: readonly string[], signal: AbortSignal): Promise<CveAnswer["epss"]> {
  if (ids.length === 0) return Promise.resolve(new Map())
  return fetchEpss(ids, signal).catch((error: unknown) => {
    if (isAbort(error)) throw error
    return "unknown" as const
  })
}

export function epssOf(answer: Pick<CveAnswer, "epss">, id: string): Epss | null | "unknown" {
  return typeof answer.epss === "string" ? "unknown" : (answer.epss.get(id) ?? null)
}

const isExploited = (record: CveRecord) =>
  record.exploited !== null && record.exploited !== "unknown"

// for records already in order
export function listVerdict(answer: CveAnswer): CveVerdict {
  const { records, product } = answer
  const total = answer.total ?? records.length
  const of = product ? ` for ${product.title}` : ""
  const what = total === 1 ? "1 CVE" : `${total.toLocaleString("en-US")} CVEs`
  const exploited = records.filter(isExploited)
  if (product && total === 0) {
    return {
      lead: `NVD lists no CVE${of}.`,
      rest: " That covers this exact release only, and is not proof that it is safe.",
    }
  }
  if (records.length === 0) {
    return {
      lead: `NVD lists ${what}${of}, too many to rank here.`,
      rest: " None of them is on CISA's list of exploited vulnerabilities.",
    }
  }
  if (exploited.length > 0) {
    return {
      lead: `${exploited.length} of ${what}${of} ${exploited.length === 1 ? "is" : "are"} exploited in the wild.`,
      rest: ` Start with ${records[0].id}.${answer.total ? " The rest are too many to list here." : ""}`,
    }
  }
  const unsure = records.filter((record) => record.exploited === "unknown").length
  const [top] = records
  const estimate = epssOf(answer, top.id)
  const next =
    estimate && estimate !== "unknown"
      ? ` ${top.id} has the highest estimated chance of attack in the next 30 days, ${formatChance(estimate.probability)}.`
      : ""
  return {
    lead: `${what}${of}, ${unsure > 0 ? "none known to be exploited" : "none on CISA's exploited list"}.`,
    rest: next + (unsure > 0 ? ` That could not be checked for ${unsure}.` : ""),
  }
}
