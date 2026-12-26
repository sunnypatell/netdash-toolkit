import { describe, expect, it } from "vitest"
import { botClaim } from "@/lib/ua-bots"
import {
  automatedShare,
  hintRows,
  readUaInput,
  shortVersion,
  summarizeUa,
  userAgentIn,
} from "@/lib/ua-input"
import { parseUa } from "@/lib/ua-parse"

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
const claim = (ua: string) => botClaim(ua, parseUa(ua))

describe("finding the user agent in a line", () => {
  it.each([
    ["a bare one", CHROME, CHROME],
    ["a bare tool", "curl/8.5.0", "curl/8.5.0"],
    [
      "the combined log format",
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET /a/1.2 HTTP/1.1" 200 5 "https://example.com/" "${CHROME}"`,
      CHROME,
    ],
    [
      "a combined log with a forwarded address after it",
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET / HTTP/1.1" 200 5 "-" "${CHROME}" "203.0.113.9"`,
      CHROME,
    ],
    ["a json log", `{"req":{"headers":{"user-agent":"curl/8.5.0"}},"status":200}`, "curl/8.5.0"],
    ["a flat json log", `{"http_user_agent":"${CHROME}","remote_addr":"192.0.2.1"}`, CHROME],
    ["key=value", `level=info user_agent="curl/8.5.0" status=200`, "curl/8.5.0"],
    [
      "iis",
      "2026-01-05 09:00:12 192.0.2.1 GET / - 443 - 203.0.113.9 Mozilla/5.0+(Windows+NT+10.0;+Win64;+x64)+Chrome/140.0.0.0 - 200 0 0 15",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0",
    ],
  ])("%s", (_name, line, ua) => {
    expect(userAgentIn(line)).toBe(ua)
  })

  it("does not take a request, a referrer or prose for one", () => {
    for (const line of [
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET /x/1.0 HTTP/1.1" 200 5 "https://example.com/" "-"`,
      "server started",
      "",
    ])
      expect(userAgentIn(line), line).toBeNull()
  })
})

describe("reading what was pasted", () => {
  it("counts a log, most frequent first", () => {
    const log = [`"${CHROME}"`, '"curl/8.5.0"', `"${CHROME}"`, "server started"].join("\n")
    expect(readUaInput(log)).toEqual({
      agents: [
        { ua: CHROME, count: 2 },
        { ua: "curl/8.5.0", count: 1 },
      ],
      hints: null,
      skipped: 1,
    })
  })

  it("reads request headers, and headers from a copied curl command", () => {
    const headers = `GET / HTTP/1.1
Host: example.com
User-Agent: ${CHROME}
sec-ch-ua: "Chromium";v="140", "Not=A?Brand";v="24", "Google Chrome";v="140"
sec-ch-ua-mobile: ?0
sec-ch-ua-platform: "Windows"
sec-ch-ua-platform-version: "19.0.0"`
    const curl = `curl 'https://example.com/' \\
  -H 'user-agent: ${CHROME}' \\
  -H 'sec-ch-ua: "Chromium";v="140", "Not=A?Brand";v="24", "Google Chrome";v="140"' \\
  -H 'sec-ch-ua-mobile: ?0' \\
  -H 'sec-ch-ua-platform: "Windows"' \\
  -H 'sec-ch-ua-platform-version: "19.0.0"'`
    for (const text of [headers, curl]) {
      const { agents, hints } = readUaInput(text)
      expect(agents).toEqual([{ ua: CHROME, count: 1 }])
      expect(hints).toMatchObject({ mobile: false, platform: "Windows", platformVersion: "19.0.0" })
      expect(hints?.brands).toHaveLength(3)
      expect(summarizeUa(CHROME, hints).lead).toBe("Chrome 140 on Windows 11")
      expect(hintRows(hints!).map((row) => row.header)).toEqual([
        "Sec-CH-UA",
        "Sec-CH-UA-Mobile",
        "Sec-CH-UA-Platform",
        "Sec-CH-UA-Platform-Version",
      ])
    }
  })

  it("takes one unknown line at its word", () => {
    expect(readUaInput("something odd").agents).toEqual([{ ua: "something odd", count: 1 }])
  })
})

describe("the answer in one sentence", () => {
  it.each([
    [CHROME, "Chrome 140 on Windows 10 or 11", ", a computer"],
    [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Claims to be Googlebot 2.1",
      " from Google, a search crawler",
    ],
    ["curl/8.5.0", "Claims to be curl 8.5.0", ", a command line client"],
    [
      "Mozilla/5.0 (compatible; AcmeBot/1.0; +https://example.com/bot)",
      "Claims to be AcmeBot 1",
      ", an automated client",
    ],
    ["something odd", "Not a browser or crawler this tool knows", ""],
  ])("%s", (ua, lead, rest) => {
    expect(summarizeUa(ua)).toEqual({ lead, rest })
  })

  it("shortens a version only when it says no more", () => {
    expect(shortVersion("140.0.0.0")).toBe("140")
    expect(shortVersion("17.0")).toBe("17")
    expect(shortVersion("8.5.0")).toBe("8.5.0")
    expect(shortVersion("10.0")).toBe("10")
    expect(shortVersion("")).toBe("")
  })
})

describe("known crawlers", () => {
  it("names the operator and how to check", () => {
    expect(
      claim(
        "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.6422.76 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
      )
    ).toMatchObject({
      name: "Googlebot",
      version: "2.1",
      operator: "Google",
      check: { domains: ["googlebot.com", "google.com", "googleusercontent.com"] },
    })
    expect(
      claim("Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)")
    ).toMatchObject({
      operator: "Anthropic",
    })
    expect(claim("facebookexternalhit/1.1")).toMatchObject({ check: { asn: "AS32934" } })
  })

  it("has nothing to say about a person's browser", () => {
    expect(claim(CHROME)).toBeNull()
  })
})

describe("what browsers no longer say", () => {
  it("does not believe the android 10 and model k placeholder", () => {
    const report = parseUa(
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
    )
    expect(report.os).toEqual({ name: "Android", version: "" })
    expect(report.device.model).toBe("")
    expect(report.precisionNote).toMatch(/neither is real/)
  })

  it("does not believe ios 18 from safari 26", () => {
    const report = parseUa(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
    )
    expect(report.os.version).toBe("26 or later")
    expect(report.osVersionAmbiguous).toBe(true)
  })

  it("does not believe macos 10.15 from firefox either", () => {
    expect(
      parseUa(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0"
      ).os.version
    ).toBe("10.15 or later")
  })
})

describe("automatedShare", () => {
  it("never rounds a few to none or nearly all to all", () => {
    expect(automatedShare(0, 9000)).toBe("none")
    expect(automatedShare(1, 9000)).toBe("under 1%")
    expect(automatedShare(3, 4)).toBe("75%")
    expect(automatedShare(8999, 9000)).toBe("over 99%")
    expect(automatedShare(4, 4)).toBe("all")
  })
})
