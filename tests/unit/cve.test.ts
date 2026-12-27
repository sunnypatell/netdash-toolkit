import { afterEach, describe, expect, it, vi } from "vitest"
import {
  compareCves,
  cveVerdict,
  explainVector,
  extractCveIds,
  fetchCves,
  formatChance,
  formatPercentile,
  fromCveProgram,
  fromNvd,
  listVerdict,
  lookUpCves,
  parseCpe,
  pickProducts,
  readCveQuery,
  severityOf,
  shortCpe,
  weaknessNames,
  type CveProgramRecord,
  type CveRecord,
  type Epss,
  type NvdCve,
} from "@/lib/net/providers/cve"

const nvd = (id: string, extra: Partial<NvdCve> = {}): NvdCve => ({
  id,
  published: "2021-12-10T10:15:09.143",
  lastModified: "2026-08-11T17:02:11.000",
  vulnStatus: "Analyzed",
  descriptions: [
    { lang: "es", value: "Fallo." },
    { lang: "en", value: "Apache Log4j2 JNDI features do not protect against LDAP endpoints." },
  ],
  ...extra,
})

const metric = (source: string, version: string, baseScore: number, vectorString = "") => ({
  source,
  type: "Primary",
  cvssData: { version, vectorString, baseScore },
})

const log4j = nvd("CVE-2021-44228", {
  cisaExploitAdd: "2021-12-10",
  cisaActionDue: "2021-12-24",
  cisaRequiredAction: "Apply updates.",
  cisaVulnerabilityName: "Apache Log4j2 Remote Code Execution Vulnerability",
  metrics: {
    cvssMetricV2: [metric("nvd@nist.gov", "2.0", 9.3)],
    cvssMetricV31: [
      metric("134c704f-9b21-4f2e-91b3-4a467353bcc0", "3.1", 9.8),
      metric("nvd@nist.gov", "3.1", 10, "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H"),
    ],
  },
  weaknesses: [
    { description: [{ lang: "en", value: "CWE-20" }] },
    { description: [{ lang: "en", value: "NVD-CWE-noinfo" }] },
    { description: [{ lang: "en", value: "CWE-20" }] },
  ],
  configurations: [
    {
      nodes: [
        {
          cpeMatch: [
            {
              vulnerable: true,
              criteria: "cpe:2.3:a:cisco:unified_im:*:*:*:*:*:*:*:*",
              versionEndExcluding: "11.5\\(1\\)",
            },
            {
              vulnerable: true,
              criteria: "cpe:2.3:a:apache:log4j:*:*:*:*:*:*:*:*",
              versionStartIncluding: "2.13.0",
              versionEndExcluding: "2.15.0",
            },
            { vulnerable: true, criteria: "cpe:2.3:a:apache:log4j:2.0:beta9:*:*:*:*:*:*" },
            { vulnerable: false, criteria: "cpe:2.3:o:linux:linux_kernel:-:*:*:*:*:*:*:*" },
          ],
        },
      ],
    },
  ],
  references: [
    { url: "http://packetstormsecurity.com/files/1", tags: ["Exploit", "Third Party Advisory"] },
    { url: "https://logging.apache.org/log4j", tags: ["Release Notes", "Vendor Advisory"] },
    { url: "https://logging.apache.org/log4j", tags: ["Patch"] },
    { url: "javascript:alert(1)" },
  ],
})

const program = (id: string, adp: CveProgramRecord["containers"]["adp"]): CveProgramRecord => ({
  cveMetadata: { cveId: id, state: "PUBLISHED", datePublished: "2024-04-12T07:20:00Z" },
  containers: {
    cna: {
      title: "PAN-OS command injection",
      descriptions: [{ lang: "en", value: "A command injection." }],
      providerMetadata: { shortName: "palo_alto" },
      metrics: [{ format: "CVSS", cvssV3_1: { version: "3.1", baseScore: 10, vectorString: "" } }],
      affected: [
        {
          vendor: "Palo Alto Networks",
          product: "PAN-OS",
          versions: [
            { version: "10.2.0", lessThan: "10.2.9-h1", status: "affected" },
            { version: "9.0.0", status: "unaffected" },
          ],
        },
        { vendor: "Palo Alto Networks", product: "Cloud NGFW", defaultStatus: "unaffected" },
      ],
    },
    adp,
  },
})

const kev = {
  providerMetadata: { shortName: "CISA-ADP" },
  metrics: [{ other: { type: "kev", content: { dateAdded: "2024-04-12" } } }],
}

const epss = (probability: number, percentile = 0.5): Epss => ({
  probability,
  percentile,
  date: "2026-12-24",
})

const signal = () => new AbortController().signal

describe("extractCveIds", () => {
  it("picks every id out of pasted text, once and in order", () => {
    expect(
      extractCveIds("fixes cve-2021-44228 and CVE‑2023‑44487 (see CVE-2021-44228), CVE 2014 0160")
    ).toEqual(["CVE-2021-44228", "CVE-2023-44487", "CVE-2014-0160"])
  })

  it("accepts the number alone, but only when it is all there is", () => {
    expect(extractCveIds(" 2021-44228 ")).toEqual(["CVE-2021-44228"])
    expect(extractCveIds("ticket 2021-44228 is open")).toEqual([])
  })

  it("joins an id that a pdf broke at the hyphen", () => {
    expect(extractCveIds("see CVE-2021-\r\n  44228.")).toEqual(["CVE-2021-44228"])
  })
})

describe("fromNvd", () => {
  const record = fromNvd(log4j)

  it("leads with NVD's own 3.1 score and keeps the others", () => {
    expect(record.score).toMatchObject({ version: "3.1", score: 10, severity: "critical" })
    expect(record.scores.map(({ source, version }) => `${source} ${version}`)).toEqual([
      "NVD 3.1",
      "CISA 3.1",
      "NVD 2.0",
    ])
  })

  it("reads the KEV fields and dates", () => {
    expect(record.exploited).toEqual({
      added: "2021-12-10",
      due: "2021-12-24",
      action: "Apply updates.",
    })
    expect(record.published).toBe("2021-12-10")
    expect(record.description).toMatch(/^Apache Log4j2/)
    expect(record.weaknesses).toEqual(["CWE-20"])
  })

  it("puts the product the text is about first, and words the ranges", () => {
    expect(record.affected).toEqual([
      { name: "apache log4j", versions: ["2.0 beta9", "from 2.13.0, before 2.15.0"] },
      { name: "cisco unified im", versions: ["before 11.5(1)"] },
    ])
  })

  it("groups references and drops anything that is not a web page", () => {
    expect(record.references.map(({ url, kind }) => [url, kind])).toEqual([
      ["http://packetstormsecurity.com/files/1", "exploit"],
      ["https://logging.apache.org/log4j", "patch"],
    ])
  })

  it("says who scored it, but never as a bare uuid", () => {
    const { scores } = fromNvd(
      nvd("CVE-2026-2", {
        metrics: {
          cvssMetricV31: [
            metric("416baaa9-dc9f-4396-8d5f-8c081fb06d67", "3.1", 7.8),
            metric("security@vendor.example", "3.1", 7),
          ],
        },
      })
    )
    expect(scores.map(({ source }) => source)).toEqual(["the reporter", "vendor.example"])
  })

  it.each(["Deferred", "Received", "Undergoing Analysis"])(
    "warns that a %s record is not finished",
    (vulnStatus) => {
      expect(fromNvd(nvd("CVE-2026-3", { vulnStatus })).awaiting).toBe(true)
    }
  )

  it("reads a list of safe versions as everything else being affected", () => {
    const linux = { vendor: "Linux", product: "Linux", defaultStatus: "affected" }
    const versions = [
      { version: "5.3", status: "affected" },
      { version: "0", lessThan: "5.3", status: "unaffected" },
      { version: "6.6.17", lessThanOrEqual: "6.6.*", status: "unaffected" },
    ]
    const affected = (entry: object) =>
      fromNvd(nvd("CVE-2026-4", { affected: [{ affectedData: [entry] }] })).affected
    expect(affected({ ...linux, versions })).toEqual([
      { name: "Linux", versions: ["all except before 5.3, 6.6.17 to 6.6.*"] },
    ])
    expect(affected(linux)).toEqual([{ name: "Linux", versions: ["all versions"] }])
    const fixed = [{ version: "0", lessThan: "1.10.2", status: "affected" }]
    expect(affected({ ...linux, versions: fixed })).toEqual([
      { name: "Linux", versions: ["before 1.10.2"] },
    ])
  })

  it("names the service pack of a product without a version of its own", () => {
    const node = (criteria: string) => ({ vulnerable: true, criteria })
    const cpeMatch = [
      node("cpe:2.3:o:microsoft:windows_7:-:sp1:*:*:*:*:*:*"),
      node("cpe:2.3:o:microsoft:windows_server_2008:r2:sp1:*:*:*:*:x64:*"),
      node("cpe:2.3:o:microsoft:windows_10:-:*:*:*:*:*:*:*"),
    ]
    const record = fromNvd(nvd("CVE-2019-0708", { configurations: [{ nodes: [{ cpeMatch }] }] }))
    const versions = Object.fromEntries(record.affected.map((it) => [it.name, it.versions]))
    expect(versions).toEqual({
      "microsoft windows 7": ["sp1"],
      "microsoft windows server 2008": ["r2 sp1"],
      "microsoft windows 10": ["all versions"],
    })
  })

  it("does not invent a score or an exploited flag for a new record", () => {
    const fresh = fromNvd(nvd("CVE-2026-1", { vulnStatus: "Awaiting Analysis" }))
    expect(fresh).toMatchObject({ awaiting: true, score: null, exploited: null, affected: [] })
  })
})

describe("fromCveProgram", () => {
  it("reads the score, the affected range and the KEV date", () => {
    const record = fromCveProgram(program("CVE-2024-3400", [kev]), "CVE Program")
    expect(record.score).toMatchObject({ score: 10, severity: "critical", source: "palo alto" })
    expect(record.affected).toEqual([
      { name: "Palo Alto Networks PAN-OS", versions: ["from 10.2.0, before 10.2.9-h1"] },
    ])
    expect(record.exploited).toEqual({ added: "2024-04-12", due: null, action: null })
  })

  it("says where an open range was fixed", () => {
    const record = program("CVE-2021-44228", undefined)
    const range = (more: object) => {
      const versions = [{ version: "2.0-beta9", status: "affected", ...more }]
      record.containers.cna!.affected = [{ product: "Log4j", versions }]
      return fromCveProgram(record, "CVE Program").affected[0].versions
    }
    const changes = [
      { at: "2.3.1", status: "unaffected" },
      { at: "2.4", status: "affected" },
      { at: "2.12.2", status: "unaffected" },
    ]
    expect(range({ lessThan: "log4j-core*", changes })).toEqual([
      "2.0-beta9 and later, fixed in 2.3.1 or 2.12.2",
    ])
    expect(range({ lessThan: "*" })).toEqual(["2.0-beta9 and later"])
    expect(range({ lessThan: "2.*" })).toEqual(["2.0-beta9 to 2.*"])
  })

  it("says unknown, not unlisted, when CISA has added nothing to the record", () => {
    expect(fromCveProgram(program("CVE-2024-1", undefined), "CIRCL").exploited).toBe("unknown")
    const quiet = { providerMetadata: { shortName: "CISA-ADP" }, metrics: [] }
    expect(fromCveProgram(program("CVE-2024-1", [quiet]), "CIRCL").exploited).toBeNull()
  })
})

describe("severity and estimates in words", () => {
  it("uses the CVSS bands, and stops 2.0 at high", () => {
    expect([0, 0.1, 3.9, 4, 6.9, 7, 8.9, 9, 10].map((score) => severityOf(score))).toEqual([
      "none",
      "low",
      "low",
      "medium",
      "medium",
      "high",
      "high",
      "critical",
      "critical",
    ])
    expect(severityOf(9.3, "2.0")).toBe("high")
  })

  it("never rounds a chance to zero or to certain", () => {
    expect([0.00001, 0.0123, 0.42, 0.99999].map(formatChance)).toEqual([
      "under 0.1%",
      "1.2%",
      "42%",
      "over 99%",
    ])
    expect(formatPercentile(0.99999)).toBe("higher than 99% of all CVEs")
  })

  it("explains the vector, and declines the old 2.0 letters", () => {
    expect(explainVector("CVSS:3.1/AV:N/AC:H/PR:L/UI:R/S:U/C:H/I:N/A:L")).toBe(
      "An attacker works over the network and needs an ordinary account; a user has to do something. It depends on conditions the attacker does not control. Success lets them read data and slow or interrupt the service."
    )
    // a malicious document is scored as local, with nobody but the victim on the machine
    expect(explainVector("CVSS:3.1/AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H")).toMatch(
      /^An attacker has to get a user to open a file or run a program, and needs no login/
    )
    expect(explainVector("AV:N/AC:M/Au:N/C:C/I:C/A:C")).toBeNull()
  })

  it("names weaknesses from the bundled list", async () => {
    expect(await weaknessNames(["CWE-79", "CWE-999999"])).toEqual(
      new Map([
        [
          "CWE-79",
          "Improper Neutralization of Input During Web Page Generation (Cross-site Scripting)",
        ],
      ])
    )
  })
})

describe("cveVerdict", () => {
  const quiet = fromNvd({ ...log4j, cisaExploitAdd: undefined })

  it("puts known exploitation before any estimate", () => {
    expect(cveVerdict(fromNvd(log4j), epss(0.001)).lead).toBe(
      "Critical, and exploited in the wild."
    )
  })

  it("does not read a missing estimate as a low one", () => {
    expect(cveVerdict(quiet, null).rest).toMatch(/no exploitation estimate yet/)
    expect(cveVerdict(quiet, "unknown").rest).toMatch(/could not be fetched/)
    expect(cveVerdict(quiet, epss(0.002)).lead).toBe("Critical, and unlikely to be attacked soon.")
    expect(cveVerdict(quiet, epss(0.12)).lead).toBe(
      "Critical, and more likely than most to be attacked."
    )
    expect(cveVerdict(quiet, epss(0.6)).lead).toBe("Critical, and likely to be attacked.")
  })

  it("says when exploitation could not be checked, and when an id was withdrawn", () => {
    expect(cveVerdict({ ...quiet, exploited: "unknown" }, null).rest).toMatch(
      /could not be checked/
    )
    expect(cveVerdict({ ...quiet, state: "rejected" }, null).lead).toBe("Rejected.")
  })
})

describe("compareCves", () => {
  it("sorts by exploitation, then the estimate, then the score", () => {
    const record = (id: string, score: number, exploited = false): CveRecord => ({
      ...fromNvd(
        nvd(id, {
          metrics: { cvssMetricV31: [metric("nvd@nist.gov", "3.1", score)] },
          ...(exploited ? { cisaExploitAdd: "2024-01-01" } : {}),
        })
      ),
    })
    const estimates = new Map([
      ["CVE-2024-0001", epss(0.01)],
      ["CVE-2024-0002", epss(0.6)],
    ])
    const records = [
      record("CVE-2024-0003", 5),
      record("CVE-2024-0004", 9.8),
      record("CVE-2024-0001", 9.9),
      record("CVE-2024-0002", 4),
      record("CVE-2024-0005", 3, true),
    ].sort(compareCves(estimates))
    expect(records.map(({ id }) => id.at(-1))).toEqual(["5", "2", "1", "4", "3"])
    expect(listVerdict({ records, missing: [], unchecked: [], epss: estimates }).lead).toBe(
      "1 of 5 CVEs is exploited in the wild."
    )
  })
})

describe("product queries", () => {
  it("completes a CPE from either form", () => {
    expect(parseCpe("cpe:/a:apache:http_server:2.4.7")).toBe(
      "cpe:2.3:a:apache:http_server:2.4.7:*:*:*:*:*:*:*"
    )
    expect(parseCpe("cpe:/a:openbsd:openssh:6.6.1p1")).toBe(
      "cpe:2.3:a:openbsd:openssh:6.6.1:p1:*:*:*:*:*:*"
    )
    expect(parseCpe("cpe:/o:canonical:ubuntu_linux")).toBeNull()
  })

  it("survives a trip through the shortened form kept in the link", () => {
    for (const cpe of [
      "cpe:2.3:a:f5:nginx:1.18.0:*:*:*:*:*:*:*",
      "cpe:2.3:a:openbsd:openssh:6.6.1:p1:*:*:*:*:*:*",
      "cpe:2.3:a:x:plugin:1.0:*:*:*:*:wordpress:*:*",
      "cpe:2.3:a:cisco:im:11.5\\(1\\):*:*:*:*:*:*:*",
    ]) {
      expect(parseCpe(shortCpe(cpe))).toBe(cpe)
    }
  })

  it("needs a name and a version before it searches", () => {
    expect(readCveQuery("nginx/1.18.0")).toEqual({
      kind: "product",
      search: "keywordSearch=nginx%201.18.0",
    })
    expect(readCveQuery("cisco ios 15.2(4)M").kind).toBe("product")
    expect(readCveQuery("nginx").kind).toBe("invalid")
    expect(readCveQuery("1.18.0").kind).toBe("invalid")
  })

  it.each([
    ["Apache/2.4.41 (Ubuntu)", "Apache 2.4.41"],
    ["SSH-2.0-OpenSSH_8.9p1 Ubuntu-3ubuntu0.6", "OpenSSH 8.9"],
    ["mysql 1:8.0.33-0ubuntu0.20.04.2", "mysql 8.0.33"],
    ["PHP/7.4.3-4ubuntu2.24", "PHP 7.4.3"],
  ])("keeps the product and the version out of %s", (typed, wanted) => {
    expect(readCveQuery(typed)).toEqual({
      kind: "product",
      search: `keywordSearch=${encodeURIComponent(wanted)}`,
    })
  })

  it("leaves out retired names, and previews when there is a release", () => {
    const item = (cpeName: string, deprecated = false) => ({
      cpe: { cpeName, deprecated, titles: [{ lang: "en", title: cpeName.split(":")[4] }] },
    })
    const products = [
      item("cpe:2.3:a:nginx:nginx:1.18.0:*:*:*:*:*:*:*", true),
      item("cpe:2.3:a:f5:nginx:1.18.0:rc1:*:*:*:*:*:*"),
      item("cpe:2.3:a:f5:nginx:1.18.0:*:*:*:*:*:*:*"),
    ]
    expect(pickProducts({ products }).map(({ cpe }) => cpe)).toEqual([products[2].cpe.cpeName])
    expect(pickProducts({ products: products.slice(0, 2) })).toHaveLength(1)
  })
})

describe("lookups", () => {
  type Route = (url: string) => unknown
  const urls: string[] = []

  function serve(route: Route) {
    urls.length = 0
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      urls.push(url)
      const sent = [...new Headers(init?.headers).keys()]
      expect(sent.filter((name) => name !== "accept")).toEqual([])
      const body = route(url)
      if (body === undefined) return new Response("{}", { status: 404 })
      if (body instanceof Error) throw body
      return new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      })
    })
  }
  afterEach(() => vi.unstubAllGlobals())

  const page = (...cves: NvdCve[]) => ({
    totalResults: cves.length,
    vulnerabilities: cves.map((cve) => ({ cve })),
  })

  it("asks NVD for the whole list at once, and the CVE Program only for what it lacks", async () => {
    serve((url) => {
      if (url.includes("nvd.nist.gov")) return page(nvd("CVE-2090-10001"))
      if (url.endsWith("CVE-2090-10002")) return program("CVE-2090-10002", [kev])
      return undefined
    })
    const batch = await fetchCves(["CVE-2090-10001", "CVE-2090-10002", "CVE-2090-10003"], signal())
    expect(batch.records.map(({ id, source }) => [id, source])).toEqual([
      ["CVE-2090-10001", "NVD"],
      ["CVE-2090-10002", "CVE Program"],
    ])
    expect(batch.missing).toEqual(["CVE-2090-10003"])
    expect(batch.unchecked).toEqual([])
    expect(urls.filter((url) => url.includes("nvd.nist.gov"))).toHaveLength(1)
  })

  it("does not call an id missing when nothing could answer for it", async () => {
    serve((url) => {
      if (url.endsWith("CVE-2091-10001")) return program("CVE-2091-10001", undefined)
      return new TypeError("Failed to fetch")
    })
    const batch = await fetchCves(["CVE-2091-10001", "CVE-2091-10002"], signal())
    expect(batch.records).toHaveLength(1)
    expect(batch.missing).toEqual([])
    expect(batch.unchecked).toEqual(["CVE-2091-10002"])
    await expect(fetchCves(["CVE-2091-10003"], signal())).rejects.toThrow()
  })

  it("shows the record when the estimate fails", async () => {
    serve((url) =>
      url.includes("nvd.nist.gov") ? page(nvd("CVE-2092-10001")) : new TypeError("Failed to fetch")
    )
    const answer = await lookUpCves("CVE-2092-10001", signal(), () => {})
    expect(answer.records).toHaveLength(1)
    expect(answer.epss).toBe("unknown")
  })

  it("asks which product, then looks up exactly the one that was picked", async () => {
    const cpe = (update: string) => `cpe:2.3:a:openbsd:openssh:6.6.1:${update}:*:*:*:*:*:*`
    serve((url) => {
      if (url.includes("/cpes/")) {
        return {
          products: ["*", "p1"].map((update) => ({
            cpe: {
              cpeName: cpe(update),
              deprecated: false,
              titles: [{ lang: "en", title: `OpenSSH 6.6.1 ${update}` }],
            },
          })),
        }
      }
      if (url.includes("cpeName=")) return page(nvd("CVE-2093-10001"))
      return { data: [] }
    })
    const question = await lookUpCves("openssh 6.6.1p1", signal(), () => {})
    expect(question.choices?.map(({ cpe }) => cpe)).toEqual([cpe("*"), cpe("p1")])
    expect(urls.some((url) => url.includes("cpeName="))).toBe(false)

    const answer = await lookUpCves(shortCpe(cpe("p1")), signal(), () => {})
    expect(answer.product?.cpe).toBe(cpe("p1"))
    expect(urls.at(-2)).toContain(`cpeName=${encodeURIComponent(cpe("p1"))}&isVulnerable`)
  })

  const release = (cpeName: string) => ({
    products: [{ cpe: { cpeName, deprecated: false, titles: [{ lang: "en", title: "Kernel" }] } }],
  })

  it("counts every CVE of a release that has too many to load, and loads the exploited ones", async () => {
    const kernel = "cpe:2.3:o:linux:linux_kernel:5.10:-:*:*:*:*:*:*"
    serve((url) => {
      if (url.includes("/cpes/")) return release(kernel)
      if (url.includes("hasKev")) return page(nvd("CVE-2094-2", { cisaExploitAdd: "2094-01-01" }))
      if (url.includes("cpeName=")) return { ...page(nvd("CVE-2094-1")), totalResults: 6966 }
      return { data: [] }
    })
    const answer = await lookUpCves("linux kernel 5.10", signal(), () => {})
    expect(answer.records.map(({ id }) => id)).toEqual(["CVE-2094-2"])
    expect(listVerdict(answer).lead).toBe("1 of 6,966 CVEs for Kernel is exploited in the wild.")
  })

  it("never says a product has no CVE before the list arrived", async () => {
    serve((url) =>
      url.includes("/cpes/")
        ? release("cpe:2.3:a:x:product:9.1:*:*:*:*:*:*:*")
        : new TypeError("Failed to fetch")
    )
    const partial: { awaitingList?: boolean }[] = []
    await expect(
      lookUpCves("product 9.1", signal(), (answer) => partial.push(answer))
    ).rejects.toThrow()
    expect(partial.map(({ awaitingList }) => awaitingList)).toEqual([true])
  })
})
