import { describe, expect, it } from "vitest"
import {
  defang,
  lookalikes,
  parkingOperator,
  readDomain,
  relationTo,
  type Candidate,
  type DomainParts,
  type Trick,
} from "@/lib/lookalike"
import { decodeLabel, unicodeHost } from "@/lib/punycode"

function parts(host: string): DomainParts {
  const reading = readDomain(host)
  if (!reading.ok) throw new Error(reading.error)
  return reading.parts
}

const generate = (host: string) => lookalikes(parts(host))
const named = (list: Candidate[], trick: Trick) =>
  list.filter((item) => item.trick === trick).map((item) => item.domain)

describe("readDomain", () => {
  it.each([
    ["example.com", "example", "com", ""],
    ["login.example.com", "example", "com", "login"],
    ["www.example.co.uk", "example", "co.uk", "www"],
    ["shop.example.com.au", "example", "com.au", "shop"],
    ["a.b.example.co.jp", "example", "co.jp", "a.b"],
    ["shop.example.uk.com", "example", "uk.com", "shop"],
  ])("splits %s", (host, name, suffix, subdomain) => {
    expect(parts(host)).toMatchObject({ name, suffix, subdomain, registrable: `${name}.${suffix}` })
  })

  it("reads an idn name as the letters people see", () => {
    expect(parts("xn--bcher-kva.de").name).toBe("bücher")
  })

  it.each([
    ["co.uk", /ending, not a name/],
    ["someone.github.io", /belong to that service/],
    ["printer.local", /Nobody can register/],
  ])("refuses %s", (host, message) => {
    const reading = readDomain(host)
    expect(reading.ok ? "" : reading.error).toMatch(message)
  })
})

describe("decodeLabel", () => {
  it.each([
    ["bücher", "xn--bcher-kva"],
    ["münchen", "xn--mnchen-3ya"],
    ["аррӏе", "xn--80ak6aa92e"],
    ["例え", "xn--r8jz45g"],
    ["他们为什么不说中文", "xn--ihqwcrb4cv8a8dqg056pqjye"],
    ["façade-café", "xn--faade-caf-r3a3a"],
  ])("undoes what the url parser did to %s", (unicode, ascii) => {
    expect(new URL(`http://${unicode}.com/`).hostname).toBe(`${ascii}.com`)
    expect(decodeLabel(ascii)).toBe(unicode)
  })

  it("leaves plain and broken labels alone", () => {
    expect(decodeLabel("example")).toBe("example")
    expect(decodeLabel("xn--a!")).toBe("xn--a!")
    // plain letters with nothing encoded behind them, which no browser takes for "abc"
    expect(decodeLabel("xn--abc-")).toBe("xn--abc-")
    expect(decodeLabel("xn--")).toBe("xn--")
  })

  it("reads a name however it was capitalised", () => {
    expect(unicodeHost("WWW.XN--Bcher-KVA.de")).toBe("WWW.bücher.de")
  })
})

describe("lookalikes", () => {
  const list = generate("example.com")
  const names = new Set(list.map((item) => item.domain))

  it("makes one of every trick", () => {
    expect(named(list, "homoglyph")).toEqual(
      expect.arrayContaining(["examp1e.com", "exarnple.com"])
    )
    expect(named(list, "omission")).toContain("exmple.com")
    expect(named(list, "repetition")).toContain("exxample.com")
    expect(named(list, "transposition")).toContain("exmaple.com")
    expect(named(list, "replacement")).toContain("ezample.com")
    expect(named(list, "insertion")).toContain("exsample.com")
    expect(named(list, "addition")).toContain("examples.com")
    expect(named(list, "bitsquat")).toContain("mxample.com")
    expect(named(list, "hyphenation")).toContain("ex-ample.com")
    expect(named(list, "vowel")).toContain("exemple.com")
    expect(named(list, "subdomain")).toContain("ex.ample.com")
    expect(named(list, "word")).toEqual(
      expect.arrayContaining(["example-login.com", "secureexample.com"])
    )
    expect(named(list, "tld")).toEqual(expect.arrayContaining(["example.net", "example.co.uk"]))
    expect(named(list, "missing-dot")).toEqual(
      expect.arrayContaining(["wwwexample.com", "examplecom.com"])
    )
  })

  it("covers a whole word in cyrillic as well as one letter", () => {
    const apple = generate("apple.com").filter((item) => item.trick === "idn")
    expect(apple.map((item) => item.domain)).toContain("xn--80ak6aa92e.com")
    expect(apple.every((item) => item.domain.includes("xn--"))).toBe(true)
    expect(apple.find((item) => item.domain === "xn--80ak6aa92e.com")?.display).toBe("аррӏе.com")
  })

  it("shows the same letters the browser would", () => {
    for (const item of list.filter((candidate) => candidate.trick === "idn")) {
      expect(item.domain.split(".").map(decodeLabel).join(".")).toBe(item.display)
    }
  })

  it("never repeats a name, returns the original, or invents an illegal one", () => {
    expect(names.size).toBe(list.length)
    expect(names.has("example.com")).toBe(false)
    for (const host of ["example.com", "a-b.co.uk", "x1.de", "xn--bcher-kva.de"]) {
      for (const { domain } of generate(host)) {
        for (const label of domain.split(".")) {
          expect(label, domain).toMatch(/^(?!-)[a-z0-9-]{1,63}(?<!-)$/)
        }
      }
    }
  })

  it("asks about the owner's name when a dot was added", () => {
    const dotted = generate("example.co.uk").find((item) => item.domain === "ex.ample.co.uk")
    expect(dotted?.registrable).toBe("ample.co.uk")
    // the last letter alone is still a name someone can hold
    expect(list.find((item) => item.domain === "exampl.e.com")?.registrable).toBe("e.com")
  })

  it("drops a dot inside a two-part ending and after a subdomain", () => {
    expect(named(generate("example.co.uk"), "missing-dot")).toContain("exampleco.uk")
    expect(named(generate("mail.example.com"), "missing-dot")).toEqual(
      expect.arrayContaining(["mailexample.com", "mail-example.com"])
    )
  })

  it("puts the names easiest to mistake first", () => {
    const rank = (domain: string) => list.findIndex((item) => item.domain === domain)
    expect(rank("examp1e.com")).toBeLessThan(rank("ezample.com"))
    expect(rank("ezample.com")).toBeLessThan(rank("example-support.com"))
    expect(list.every((item) => item.similarity >= 0 && item.similarity <= 100)).toBe(true)
  })

  it("works on the letters of an idn, not on its punycode", () => {
    const swapped = generate("xn--bcher-kva.de").map((item) => item.display)
    expect(swapped).toContain("büchre.de")
    expect(swapped).toContain("bücher-login.de")
  })
})

it("stays under the cap for ordinary names", () => {
  for (const host of ["ibm.com", "example.com", "microsoftonline.com", "bankofamerica.com"]) {
    expect(generate(host).length, host).toBeLessThan(1000)
  }
})

describe("relationTo", () => {
  const brand = {
    nameservers: ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"],
    addresses: ["192.0.2.10"],
    mail: ["aspmx.l.google.com", "example-com.mail.protection.outlook.com"],
  }
  const nothing = { nameservers: ["ns1.other.net"], addresses: [], mail: [] }

  it("trusts name servers and mail inside the real domain", () => {
    expect(
      relationTo("example.com", brand, { ...nothing, nameservers: ["ns1.example.com"] })?.sameOwner
    ).toBe(true)
    expect(
      relationTo("example.com", brand, { ...nothing, mail: ["mx.example.com"] })?.sameOwner
    ).toBe(true)
    expect(
      relationTo("example.com", brand, { ...nothing, nameservers: ["ns1.notexample.com"] })
    ).toBeNull()
  })

  it("trusts name servers that are assigned or private, not a provider everyone shares", () => {
    const same = { ...nothing, nameservers: [...brand.nameservers].reverse() }
    expect(relationTo("example.com", brand, same)?.sameOwner).toBe(true)
    const wikimedia = ["ns0.wikimedia.org", "ns1.wikimedia.org"]
    expect(
      relationTo(
        "wikipedia.org",
        { ...brand, nameservers: wikimedia },
        { ...nothing, nameservers: wikimedia }
      )?.sameOwner
    ).toBe(true)
    const shared = { ...brand, nameservers: ["ns31.domaincontrol.com", "ns32.domaincontrol.com"] }
    expect(
      relationTo("example.com", shared, { ...nothing, nameservers: shared.nameservers })
    ).toBeNull()
  })

  it("ignores mail hosts that every customer has", () => {
    expect(
      relationTo("example.com", brand, { ...nothing, mail: ["aspmx.l.google.com"] })
    ).toBeNull()
    expect(
      relationTo("example.com", brand, {
        ...nothing,
        mail: ["example-com.mail.protection.outlook.com"],
      })?.sameOwner
    ).toBe(true)
  })

  it("does not take every customer of a provider for the provider itself", () => {
    const google = { nameservers: ["ns1.google.com"], addresses: [], mail: ["smtp.google.com"] }
    expect(
      relationTo("google.com", google, { ...nothing, mail: ["aspmx.l.google.com"] })
    ).toBeNull()
    expect(
      relationTo("google.com", google, { ...nothing, nameservers: ["ns2.google.com"] })?.sameOwner
    ).toBe(true)
    expect(
      relationTo(
        "cloudflare.com",
        { nameservers: ["ns3.cloudflare.com"], addresses: [], mail: [] },
        { ...nothing, nameservers: ["ada.ns.cloudflare.com"] }
      )
    ).toBeNull()
  })

  it("never calls two customers of one host the same owner", () => {
    const hosted = {
      nameservers: ["ns1.wordpress.com", "ns2.wordpress.com"],
      addresses: ["192.0.78.24"],
      mail: ["cluster5.us.messagelabs.com"],
    }
    expect(relationTo("example.com", hosted, hosted)?.sameOwner).toBe(false)
  })

  it("counts a brand registrar only when the brand is there too", () => {
    const csc = { ...nothing, nameservers: ["dns1.cscdns.net", "dns2.cscdns.net"] }
    expect(relationTo("example.com", brand, csc)?.sameOwner).toBe(false)
    expect(
      relationTo("example.com", { ...brand, nameservers: ["dns3.cscdns.net"] }, csc)?.sameOwner
    ).toBe(true)
  })

  it("reports a shared address without calling it the same owner", () => {
    expect(relationTo("example.com", brand, { ...nothing, addresses: ["192.0.2.10"] })).toEqual({
      sameOwner: false,
      reason: "Same address as example.com",
    })
  })
})

it("names the parking service behind a name server", () => {
  expect(parkingOperator(["ns1.sedoparking.com"])).toBe("Sedo")
  expect(parkingOperator(["ns3.abovedomains.com"])).toBe("Above.com")
  expect(parkingOperator(["ns1.notbodis.com", "ada.ns.cloudflare.com"])).toBeNull()
  // hostinger's ordinary name servers, whatever their name says
  expect(parkingOperator(["ns1.dns-parking.com"])).toBeNull()
})

it("defangs every dot", () => {
  expect(defang("login.example.com")).toBe("login[.]example[.]com")
})
