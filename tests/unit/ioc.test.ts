import { describe, expect, it } from "vitest"
import {
  IocCollector,
  defangText,
  defangValue,
  extractIndicators,
  inSlices,
  innerUrl,
  refangText,
  textChunks,
  type IocType,
} from "@/lib/ioc"
import {
  fitsStix,
  indicatorsToCsv,
  indicatorsToText,
  stixBundle,
  stixPattern,
} from "@/lib/ioc-export"
import {
  ethereumChecksum,
  isBitcoinAddress,
  isMoneroAddress,
  keccak256,
  sha256,
} from "@/lib/wallet-checksum"

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")
const find = (text: string, type: IocType) =>
  extractIndicators(text).filter((item) => item.type === type)
const values = (text: string, type: IocType) => find(text, type).map((item) => item.value)
// what is left once likely false positives are hidden
const kept = (text: string) =>
  extractIndicators(text)
    .filter((item) => !item.noise)
    .map((item) => item.value)

describe("digests", () => {
  it("matches the published vectors", () => {
    const abc = new TextEncoder().encode("abc")
    expect(hex(sha256(abc))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    )
    expect(hex(sha256(new Uint8Array(200).fill(97)))).toBe(
      "c2a908d98f5df987ade41b5fce213067efbcc21ef2240212a41e54b5e7c28ae5"
    )
    expect(hex(keccak256(new Uint8Array()))).toBe(
      "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    )
    expect(hex(keccak256(abc))).toBe(
      "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"
    )
  })

  it("checks wallet addresses", () => {
    expect(isBitcoinAddress("1BoatSLRHtKNngkdXEeobR76b53LETtpyT")).toBe(true)
    expect(isBitcoinAddress("1BoatSLRHtKNngkdXEeobR76b53LETtpyX")).toBe(false)
    expect(isBitcoinAddress("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).toBe(true)
    expect(isBitcoinAddress("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx")).toBe(false)
    expect(isBitcoinAddress("bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr")).toBe(
      true
    )
    // invalid vectors from bip-173 and bip-350: a good checksum over a bad program
    expect(isBitcoinAddress("bc1rw5uspcuh")).toBe(false)
    expect(isBitcoinAddress("BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P")).toBe(false)
    expect(isBitcoinAddress("bc1pw5dgrnzv")).toBe(false)
    expect(ethereumChecksum("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed")).toBe("valid")
    expect(ethereumChecksum("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD")).toBe("invalid")
    expect(ethereumChecksum("0xde0b295669a9fd93d5f28d9ec85e40f4cb697bae")).toBe("none")
    const monero =
      "44AFFq5kSiGBoZ4NMDwYtN18obc8AemS33DBLWs3H7otXft3XjrpDtQGv7SqSsaBYBb98uNbr2VBBEt7f2wfn3RVGQBEP3A"
    expect(isMoneroAddress(monero)).toBe(true)
    expect(isMoneroAddress(`${monero.slice(0, -1)}B`)).toBe(false)
  })

  it("finds monero addresses that carry a payment id", () => {
    // the example in monero's own documentation
    const integrated =
      "4LL9oSLmtpccfufTMvppY6JwXNouMBzSkbLYfpAV5Usx3skxNgYeYTRj5UzqtReoS44qo9mtmXCqY45DJ852K5Jv2bYXZKKQePHES9khPK"
    expect(find(`pay ${integrated} now`, "xmr")).toMatchObject([{ value: integrated }])
    expect(find(`pay ${integrated.slice(0, -1)}L now`, "xmr")).toEqual([])
  })
})

describe("undoing disguises", () => {
  it.each([
    ["hxxps://evil[.]com/a", "https://evil.com/a"],
    ["hXXp[:]//evil(dot)com", "http://evil.com"],
    ["h**p://evil{.}com", "http://evil.com"],
    ["http[://]evil[dot]com", "http://evil.com"],
    ["fxp://evil[.]com", "ftp://evil.com"],
    ["evil [.] com", "evil.com"],
    ["evil[.com and evil.]com", "evil.com and evil.com"],
    ["admin[at]evil[.]com", "admin@evil.com"],
    ["admin (at) evil (dot) com", "admin@evil.com"],
    ["1.2.3[.]4", "1.2.3.4"],
    ["2001[:]db8[:]:1", "2001:db8::1"],
    ["2001[:]db8[::]1", "2001:db8::1"],
  ])("%s", (written, plain) => {
    expect(refangText(written)).toBe(plain)
  })

  it("leaves ordinary text and links as they are", () => {
    const text = "See HTTPS://Example.org/A?b=[1] (a) [x] f(.) at noon.\r\n\tNext."
    expect(refangText(text)).toBe(text)
  })

  it("remembers which ones were written defanged", () => {
    const found = extractIndicators("ref https://vendor.blog/post c2 evil-c2[.]com")
    expect(found.find((item) => item.value === "evil-c2.com")?.defanged).toBe(true)
    expect(found.find((item) => item.value === "vendor.blog")?.defanged).toBe(false)
  })

  it("defangs links, names, addresses and mailboxes in place", () => {
    expect(
      defangText(
        "Get https://evil.com/a.php?x=1.2 from 45.155.205.9, mail bob@evil.com. See readme.md v 10.2.3.4"
      )
    ).toBe(
      "Get hxxps://evil[.]com/a.php?x=1.2 from 45[.]155[.]205[.]9, mail bob[@]evil[.]com. See readme.md v 10.2.3.4"
    )
    expect(refangText(defangText("https://evil.com:8443/x"))).toBe("https://evil.com:8443/x")
    expect(defangValue("ipv6", "2001:db8::1")).toBe("2001[:]db8[:][:]1")
    expect(defangValue("url", "https://[2001:db8::1]:443/x")).toBe(
      "hxxps://[2001[:]db8[:][:]1]:443/x"
    )
    expect(defangValue("cidr", "45.155.205.0/24")).toBe("45[.]155[.]205[.]0/24")
    expect(defangValue("md5", "44d88612fea8a8f36de82e1278abb02f")).toBe(
      "44d88612fea8a8f36de82e1278abb02f"
    )
  })
})

describe("text from other programs", () => {
  const record = {
    url: "https://evil-c2.net/a",
    msg: "to\n45.155.205.9\tbad@evil-c2.net\r\nevil-d2.net",
  }

  it("reads and defangs json without breaking it", () => {
    for (const json of [JSON.stringify(record), JSON.stringify(record).replaceAll("/", "\\/")]) {
      expect(kept(json)).toEqual([
        "45.155.205.9",
        "evil-c2.net",
        "evil-d2.net",
        "https://evil-c2.net/a",
        "bad@evil-c2.net",
      ])
      const safe = defangText(json)
      expect(JSON.parse(safe)).toEqual({
        url: "hxxps://evil-c2[.]net/a",
        msg: "to\n45[.]155[.]205[.]9\tbad[@]evil-c2[.]net\r\nevil-d2[.]net",
      })
      expect(refangText(safe)).toBe(json)
    }
  })

  it("ends a link where the format around it does", () => {
    expect(values("[http://evil.top/b](http://evil.top/b)", "url")).toEqual(["http://evil.top/b"])
    expect(values("2024-03-05,http://evil.top/a.exe,online,45.155.205.9", "url")).toEqual([
      "http://evil.top/a.exe",
    ])
    expect(values("http://evil.top/a;http://evil.top/b", "url")).toHaveLength(2)
    expect(values("&lt;http://evil.top/a&gt; http://evil.top/b&nbsp;x", "url")).toEqual([
      "http://evil.top/a",
      "http://evil.top/b",
    ])
    expect(values("see http://evil.top/a,b,c.html now", "url")).toEqual([
      "http://evil.top/a,b,c.html",
    ])
  })

  it("does not take message ids for mailboxes", () => {
    const text = "References: <1.2.camel@gemini.top>\n <abc@relay.top>\nTo: bob@evil.top"
    expect(kept(text)).toEqual(["evil.top", "bob@evil.top"])
  })
})

describe("network indicators", () => {
  it("counts repeats once and keeps the ports", () => {
    const [item] = find("45.155.205.9:443, 45.155.205.9:8080 and 45.155.205.9", "ipv4")
    expect(item).toMatchObject({ value: "45.155.205.9", count: 3, ports: [443, 8080] })
  })

  it("sets addresses with no public meaning apart", () => {
    const scopes = Object.fromEntries(
      extractIndicators(
        "10.0.0.5 192.0.2.1 fe80::1 45.155.205.9 AS64512 AS65540 fc00::/7 db1.intranet"
      ).map((item) => [item.value, item.scope ?? null])
    )
    expect(scopes).toEqual({
      "10.0.0.5": "private",
      "192.0.2.1": "documentation",
      "fe80::1": "link-local",
      "45.155.205.9": null,
      AS64512: "private use",
      AS65540: "documentation",
      "db1.intranet": "internal name",
      "fc00::/7": "private",
    })
  })

  it("does not take version numbers, times or long dotted numbers for addresses", () => {
    expect(kept("Chrome/120.0.6099.71 Edg/120.0.0.0 version 10.2.3.4 at 10:20:30")).toEqual([])
    expect(extractIndicators("1.3.6.1.4.1.311 v1.2.3.4 300.1.1.1")).toEqual([])
    expect(kept("host example/45.155.205.9:80")).toEqual(["45.155.205.9"])
    expect(kept("FileVersion: 6.3.9.8, rev. 4.3.2.1, 1.2.3.4-beta and pkg-1.2.3.4.rpm")).toEqual([])
  })

  it("reads the other ways to write an address", () => {
    expect(find("::ffff:45.155.205.9", "ipv4")).toMatchObject([{ value: "45.155.205.9" }])
    expect(values("http://[::ffff:45.155.205.9]/a", "ipv4")).toEqual(["45.155.205.9"])
    expect(values("::ffff:45.155.205.0/120", "cidr")).toEqual(["45.155.205.0/24"])
    expect(find("9.205.155.45.in-addr.arpa", "ipv4")).toMatchObject([{ value: "45.155.205.9" }])
    expect(kept("7.0.0.45.static.isp.net")).toEqual(["7.0.0.45.static.isp.net"])
    expect(find("[2a0b:f4c2::7]:443", "ipv6")).toMatchObject([
      { value: "2a0b:f4c2::7", ports: [443] },
    ])
  })

  it("keeps the network and the address written with it", () => {
    expect(values("45.155.205.77/24", "cidr")).toEqual(["45.155.205.0/24"])
    expect(values("45.155.205.77/24", "ipv4")).toEqual(["45.155.205.77"])
    expect(values("block 45.155.205.0/24.", "cidr")).toEqual(["45.155.205.0/24"])
    expect(values("2a0b:f4c2::/40", "cidr")).toEqual(["2a0b:f4c2::/40"])
  })

  it("accepts only real endings, in any script", () => {
    expect(kept("evil.xyz foo.notatld setup.config a.b.c")).toEqual(["evil.xyz"])
    expect(kept("пример.рф bücher.de")).toEqual(["xn--e1afmkfd.xn--p1ai", "xn--bcher-kva.de"])
    expect(kept("访问evil-cn.com查看")).toEqual(["evil-cn.com"])
    expect(kept("Sent from evil-c2.net.The next step")).toEqual(["evil-c2.net"])
  })

  it("reads names inside links and mailboxes too", () => {
    expect(values("https://a.evil.top/x bob@b.evil.top", "domain")).toEqual([
      "a.evil.top",
      "b.evil.top",
    ])
    expect(values("evil-c2.net/gate.php", "url")).toEqual(["evil-c2.net/gate.php"])
    expect(values("http://user:pw@evil-c2.net:81/x", "domain")).toEqual(["evil-c2.net"])
    expect(values("http://3232235777/x", "ipv4")).toEqual(["192.168.1.1"])
  })
})

describe("links", () => {
  it("drops the punctuation around a link but keeps its own", () => {
    expect(values("(see https://evil.top/a_(b)).", "url")).toEqual(["https://evil.top/a_(b)"])
    expect(values('<a href="https://evil.top/x?a=1&amp;b=2">', "url")).toEqual([
      "https://evil.top/x?a=1&b=2",
    ])
    expect(values("[x](https://evil.top/x), https://evil.top/y!", "url")).toEqual([
      "https://evil.top/x",
      "https://evil.top/y",
    ])
    expect(values("${jndi:ldap://evil.top:1389/a}", "url")).toEqual(["ldap://evil.top:1389/a"])
  })

  it("joins a link that was wrapped, and says so", () => {
    const [item] = find(
      "The loader is fetched from the following location https://cdn.evil.top/a/b/\nlong-path/payload.bin?t=1 and then it runs.",
      "url"
    )
    expect(item.value).toBe("https://cdn.evil.top/a/b/long-path/payload.bin?t=1")
    expect(item.notes).toContain("joined across a line break")
    expect(values("<https://evil.top/one/\n  two/three>", "url")).toEqual([
      "https://evil.top/one/two/three",
    ])
    expect(values('href=3D"https://evil.top/long/pa=\nth?x=3D1"', "url")).toEqual([
      "https://evil.top/long/path?x=1",
    ])
  })

  it("does not join lines that are separate records", () => {
    const list = "https://a.evil.top/one/\nb.evil.top/two\nhttps://c.evil.top/three"
    expect(values(list, "url")).toEqual([
      "https://a.evil.top/one/",
      "b.evil.top/two",
      "https://c.evil.top/three",
    ])
    const row = (n: number) =>
      `src=45.155.205.${n} user=someone action=allowed url=https://evil.top/path/${n}/`
    expect(values(`${row(1)}\n${row(2)}`, "url")).toHaveLength(2)
    const log = (n: number) =>
      `2024/03/0${n} 10:00:00 proxy allowed GET for someone https://evil.top/long/path/${n}/`
    expect(values(`${log(1)}\n${log(2)}`, "url")).toHaveLength(2)
  })

  it("opens protection wrappers and redirects", () => {
    expect(
      innerUrl(
        "https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fevil.top%2Fa%3Fb%3D1&data=05"
      )
    ).toBe("https://evil.top/a?b=1")
    expect(
      innerUrl(
        "https://urldefense.com/v3/__https://google.com:443/search?q=a*test&gs=ps__;Kw!-612Flbf0JvQ3kNJkRi5Jg!Ue6tQudNKaShHg93trcdjqDP8se2ySE65jyCIe2K1D_uNjZ1Lnf6YLQERujngZv9UWf66ujQIQ$"
      )
    ).toBe("https://google.com:443/search?q=a+test&gs=ps")
    expect(
      innerUrl("https://urldefense.proofpoint.com/v2/url?u=http-3A__www.evil.top_a&d=DwMFaQ")
    ).toBe("http://www.evil.top/a")
    expect(innerUrl("secure-web.cisco.com/1abc/https%3A%2F%2Fevil.top%2Fa%3Fb%3D1")).toBe(
      "https://evil.top/a?b=1"
    )
    expect(innerUrl("https://evil.top/a?b=1")).toBeNull()
    expect(values("GET /r?u=https%3A%2F%2Fevil.top%2Fx", "url")).toEqual(["https://evil.top/x"])
  })
})

describe("hashes, ids and paths", () => {
  it("sorts hashes by length and spots the empty file", () => {
    const found = extractIndicators(
      "44D88612FEA8A8F36DE82E1278ABB02F 3395856ce81f2b7382dee72602f798b642f14140 d41d8cd98f00b204e9800998ecf8427e 96:Ngh2JtPmDDGC5xY7x7/lXYh2:abcDEF123456 97:Ngh2JtPmDDGC5xY7x7:abcDEF123456"
    )
    expect(found.map((item) => [item.type, item.value.slice(0, 8), item.noise ?? ""])).toEqual([
      ["md5", "44d88612", ""],
      ["md5", "d41d8cd9", "hash of an empty file"],
      ["sha1", "3395856c", ""],
      ["ssdeep", "96:Ngh2J", ""],
    ])
  })

  it("reads cve, attack, as and mac forms people type", () => {
    expect(values("cve-2021-44228 CVE 2021-44228 CVE_2024_3094", "cve")).toEqual([
      "CVE-2021-44228",
      "CVE-2024-3094",
    ])
    expect(kept("T1059.001 TA0001 S0154")).toEqual(["T1059.001", "TA0001", "S0154"])
    expect(kept("part S0154 shipped")).toEqual([])
    expect(values("AS13335, ASN 15169 as 5", "asn")).toEqual(["AS13335", "AS15169"])
    expect(find("00-1A-2B-3C-4D-5E 001a.2b3c.4d5e", "mac")).toMatchObject([
      { value: "00:1a:2b:3c:4d:5e", count: 2 },
    ])
  })

  it("reads paths and keys that hold spaces", () => {
    expect(
      values(
        'C:\\Program Files\\Foo\\bar.exe -k "C:\\Users\\J D\\My File.txt" \\\\srv\\share\\x.dll /etc/cron.d/evil "C:\\\\Temp\\\\a.dll" GET /index.html',
        "path"
      )
    ).toEqual([
      "C:\\Program Files\\Foo\\bar.exe",
      "C:\\Users\\J D\\My File.txt",
      "\\\\srv\\share\\x.dll",
      "/etc/cron.d/evil",
      "C:\\Temp\\a.dll",
    ])
    expect(
      find(
        "HKLM\\Software\\Microsoft\\Windows NT\\Run and HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows NT\\Run.",
        "registry"
      )
    ).toMatchObject([{ value: "HKLM\\Software\\Microsoft\\Windows NT\\Run", count: 2 }])
    expect(values("ran C:\\Users\\J D\\Desktop\\Invoice 2024.exe, then left", "path")).toEqual([
      "C:\\Users\\J D\\Desktop\\Invoice 2024.exe",
    ])
    expect(values("C:\\Temp\\a.exe then b.exe", "path")).toEqual(["C:\\Temp\\a.exe"])
    const oddFolder = "C:\\Program Files\\Acme, Inc\\run.exe"
    expect(values(oddFolder, "path")).toEqual([oddFolder])
  })

  it("splits a list of paths and reads the server of a share", () => {
    const paths = ["C:\\ProgramData\\a.dll", "\\\\45.77.1.2\\c$\\a.dll", "%APPDATA%\\b.dll"]
    for (const list of [
      paths.join(", "),
      paths.join("; "),
      paths.join(","),
      `"${paths.join(", ")}"`,
    ]) {
      expect(values(`Dropped files: ${list}`, "path")).toEqual(paths)
      expect(values(list, "ipv4")).toEqual(["45.77.1.2"])
    }
    expect(find("\\\\evil.com@SSL@8443\\DavWWWRoot\\x.js", "domain")).toMatchObject([
      { value: "evil.com", ports: [8443] },
    ])
    expect(values("\\\\fileserver\\share\\a.dll", "domain")).toEqual([])
    expect(defangText(paths[1])).toBe("\\\\45[.]77[.]1[.]2\\c$\\a.dll")
  })
})

describe("likely false positives", () => {
  it.each([
    "readme.md",
    "schema.org",
    "http://www.w3.org/2000/svg",
    "System.Net",
    "process.name",
    "com.google.android.youtube",
    "8.8.8.8",
    "ff:ff:ff:ff:ff:ff",
    "It finished.In time",
    "user@example.com",
    "http://vendor.example/a",
  ])("%s", (text) => {
    const found = extractIndicators(text)
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter((item) => !item.noise)).toEqual([])
  })

  it("never hides something written defanged, or a link on a service anyone can use", () => {
    expect(kept("evil[.]md")).toEqual(["evil.md"])
    expect(kept("https://github.com/evil/payload")).toEqual(["https://github.com/evil/payload"])
  })
})

describe("large and hostile input", () => {
  it("finds the same things in chunks as in one piece", async () => {
    const line = (n: number) =>
      `${n} src=45.155.${n % 200}.${n % 250} url=https://h${n}.evil.top/${n}\n`
    const text = Array.from({ length: 4000 }, (_, n) => line(n)).join("")
    expect([...textChunks(text)].join("")).toBe(text)
    expect([...textChunks(text)].length).toBeGreaterThan(1)
    const collector = new IocCollector()
    expect(await inSlices(text, (chunk) => collector.add(chunk))).toBe(true)
    const whole = new IocCollector()
    whole.add(text)
    expect(collector.finish()).toEqual(whole.finish())
    expect(await inSlices(text, () => {}, { signal: AbortSignal.abort() })).toBe(false)
  })

  it("stays quick on input made to be slow", () => {
    const started = performance.now()
    for (const unit of [
      "a.",
      "\\a",
      "abcdef01:",
      "a_b-c.",
      "a+b%c=",
      "http://a[.",
      "1.",
      "<http://a\n",
    ]) {
      // two chunks: more would only repeat the same work
      extractIndicators(unit.repeat(65_536 / unit.length))
    }
    expect(performance.now() - started).toBeLessThan(3000)
  })
})

describe("exports", () => {
  const items = extractIndicators(
    "45.155.205.9:443 45.155.205.0/24 evil-c2.net CVE-2024-3094 T1059.001 10.0.0.1 1BoatSLRHtKNngkdXEeobR76b53LETtpyT HKLM\\Soft\\Run C:\\Temp\\it's.exe AS13335 =cmd@evil.top"
  )

  it("writes stix patterns", () => {
    expect(stixPattern({ type: "ipv4", value: "45.155.205.9" })).toBe(
      "[ipv4-addr:value = '45.155.205.9']"
    )
    expect(stixPattern({ type: "cidr", value: "2a0b::/32" })).toBe(
      "[ipv6-addr:value ISSUBSET '2a0b::/32']"
    )
    expect(stixPattern({ type: "sha256", value: "ab" })).toBe("[file:hashes.'SHA-256' = 'ab']")
    expect(stixPattern({ type: "registry", value: "HKLM\\Soft\\Run" })).toBe(
      "[windows-registry-key:key = 'HKEY_LOCAL_MACHINE\\\\Soft\\\\Run']"
    )
    expect(stixPattern({ type: "path", value: "C:\\Temp\\it's.exe" })).toBe(
      "[file:name = 'it\\'s.exe' AND file:parent_directory_ref.path = 'C:\\\\Temp']"
    )
    expect(stixPattern({ type: "path", value: "C:\\a.exe" })).toBe(
      "[file:name = 'a.exe' AND file:parent_directory_ref.path = 'C:\\\\']"
    )
    expect(stixPattern({ type: "btc", value: "x" })).toBeNull()
  })

  it("builds a bundle of what stix can hold", () => {
    let next = 0
    const bundle = stixBundle(items, new Date("2024-03-05T12:00:00Z"), () => `id-${next++}`)
    expect(bundle.objects).toHaveLength(items.filter(fitsStix).length)
    expect(bundle.objects.map((object) => object.name)).not.toContain("10.0.0.1")
    expect(bundle.objects[0]).toEqual({
      type: "indicator",
      spec_version: "2.1",
      id: "indicator--id-0",
      created: "2024-03-05T12:00:00.000Z",
      modified: "2024-03-05T12:00:00.000Z",
      name: "45.155.205.9",
      pattern: "[ipv4-addr:value = '45.155.205.9']",
      pattern_type: "stix",
      valid_from: "2024-03-05T12:00:00.000Z",
    })
    expect(bundle.objects.map((object) => object.type)).toEqual(
      expect.arrayContaining(["vulnerability", "attack-pattern"])
    )
    expect(stixBundle([]).id).toMatch(
      /^bundle--[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
  })

  it("writes csv and text, defanged when asked", () => {
    expect(indicatorsToCsv(items, true)).toContain("ipv4,45[.]155[.]205[.]9,1,443,,,")
    expect(indicatorsToText(items, false)).toContain("# Domains\nevil-c2.net\n")
  })
})
