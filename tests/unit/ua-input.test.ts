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
    [
      "a combined log of an app whose name has no slash",
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET / HTTP/1.1" 200 5 "-" "NOKIA-1006"`,
      "NOKIA-1006",
    ],
    [
      "an app's own string",
      "Instagram 302.0.0.23.113 (iPhone14,2; iOS 17_0; en_US)",
      "Instagram 302.0.0.23.113 (iPhone14,2; iOS 17_0; en_US)",
    ],
    [
      "a json log that lists each header",
      `{"request":{"headers":{"Accept":["*/*"],"User-Agent":["curl/7.82.0"]}},"status":200}`,
      "curl/7.82.0",
    ],
    [
      "a json log of names and values",
      `{"httpRequest":{"headers":[{"name":"Host","value":"example.com"},{"name":"User-Agent","value":"curl/7.61.1"}]}}`,
      "curl/7.61.1",
    ],
    ["a json log", `{"req":{"headers":{"user-agent":"curl/8.5.0"}},"status":200}`, "curl/8.5.0"],
    ["a flat json log", `{"http_user_agent":"${CHROME}","remote_addr":"192.0.2.1"}`, CHROME],
    ["key=value", `level=info user_agent="curl/8.5.0" status=200`, "curl/8.5.0"],
    ["key=value without quotes", "at=info user_agent=curl/8.5.0 status=200", "curl/8.5.0"],
    ["php's print_r", `    [User-Agent] => ${CHROME}`, CHROME],
    [
      "a cloudflare log",
      `{"ClientIP":"192.0.2.7","ClientRequestUserAgent":"curl/8.5.0","EdgeResponseStatus":200}`,
      "curl/8.5.0",
    ],
    [
      "an elastic log",
      `{"agent":{"type":"filebeat","version":"8.1"},"user_agent":{"name":"Chrome","original":"${CHROME}"}}`,
      CHROME,
    ],
    ["an opentelemetry log", `{"user_agent.original":"curl/8.5.0"}`, "curl/8.5.0"],
    [
      "an akamai log",
      `{"cliIP":"192.0.2.7","UA":"Mozilla%2F5.0+%28Macintosh%3B+Intel+Mac+OS+X+10_14_3%29"}`,
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_14_3)",
    ],
    [
      "a web server log kept by docker",
      JSON.stringify({ log: `192.0.2.7 - - [x] "GET / HTTP/1.1" 200 5 "-" "curl/8.5.0"\n` }),
      "curl/8.5.0",
    ],
    [
      "a kindle, whose plus signs are its own",
      "Mozilla/5.0 (Linux; U; en-US) AppleWebKit/528.5+ (KHTML, like Gecko, Safari/528.5+) Version/4.0 Kindle/3.0 (screen 600x800; rotate)",
      "Mozilla/5.0 (Linux; U; en-US) AppleWebKit/528.5+ (KHTML, like Gecko, Safari/528.5+) Version/4.0 Kindle/3.0 (screen 600x800; rotate)",
    ],
    [
      "iis",
      "2026-01-05 09:00:12 192.0.2.1 GET / - 443 - 203.0.113.9 Mozilla/5.0+(Windows+NT+10.0;+Win64;+x64)+Chrome/140.0.0.0 - 200 0 0 15",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0",
    ],
    [
      "cloudfront",
      "2026-01-05\t09:00:12\tLAX1\t392\t192.0.2.1\tGET\td111.cloudfront.net\t/index.html\t200\t-\tMozilla/5.0%20(Windows%20NT%2010.0;%20Win64;%20x64)%20Chrome/140.0.0.0\t-\t-\tHit\tHTTP/2.0",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0",
    ],
    [
      "haproxy",
      `haproxy[14389]: 192.0.2.1:33317 [06/Feb/2026:12:14:14.655] http-in srv 200 2750 {example.com|${CHROME}} {} "GET / HTTP/1.1"`,
      CHROME,
    ],
    [
      "a plus that belongs to the program",
      "Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)",
      "Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)",
    ],
  ])("%s", (_name, line, ua) => {
    expect(userAgentIn(line)).toBe(ua)
  })

  it("does not take a request, a referrer or prose for one", () => {
    for (const line of [
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET /x/1.0 HTTP/1.1" 200 5 "https://example.com/" "-"`,
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET /what-is-a-crawler HTTP/1.1" 200 5 "-" "-"`,
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET / HTTP/1.1" 200 5 "https://en.wikipedia.org/wiki/Web_crawler" ""`,
      `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET /crawler HTTP/1.1" 200 5`,
      `2026/01/05 09:00:12 [error] 12#12: open() "/var/www/crawler" failed, request: "GET /crawler HTTP/1.1", host: "a.example"`,
      `{"request":{"headers":{"User-Agent":["-"]}}}`,
      `{"content-type":"application/json","server":"nginx/1.18.0","tz":"Europe/Berlin"}`,
      "server started",
      "Restarted after 3 errors (see the log)",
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
      unit: "line",
    })
  })

  it("adds up the counts of uniq -c", () => {
    const counted = `    812 ${CHROME}\n    143 curl/8.5.0\n     90 Google-Safety\n      7 curl/8.5.0\n      4 -`
    expect(readUaInput(counted)).toMatchObject({
      agents: [
        { ua: CHROME, count: 812 },
        { ua: "curl/8.5.0", count: 150 },
        { ua: "Google-Safety", count: 90 },
      ],
      skipped: 4,
    })
    expect(readUaInput("    143 curl/8.5.0").agents).toEqual([{ ua: "curl/8.5.0", count: 143 }])
    // cat -n puts a tab after its numbers, and an app may start with one
    expect(readUaInput(`     5\tcurl/8.5.0\n     6\t${CHROME}`).agents[0].count).toBe(1)
    const app = "4 Pics 1 Word/3.9 (iPad; iOS 7.0.2; Scale/2.00)"
    expect(readUaInput(app).agents).toEqual([{ ua: app, count: 1 }])
  })

  it("takes every line of a list, also names without a version", () => {
    const count = 1
    expect(readUaInput("curl/8.5.0\nGoogle-Safety\nGoogle-NotebookLM")).toMatchObject({
      agents: [
        { ua: "curl/8.5.0", count },
        { ua: "Google-Safety", count },
        { ua: "Google-NotebookLM", count },
      ],
      skipped: 0,
    })
    const listed = readUaInput(`user_agent\n${CHROME}\ncurl/8.5.0\nkube-probe/1.27`)
    expect(listed.agents.map(({ ua }) => ua)).toEqual([CHROME, "curl/8.5.0", "kube-probe/1.27"])
  })

  it("reads the column that a #Fields line names, and does not count # lines", () => {
    const row = (ua: string) => `2026-07-01 00:00:01 10.0.0.5 GET / 192.0.2.1 ${ua} - 200`
    const log = `#Software: Microsoft Internet Information Services 10.0
#Fields: date time s-ip cs-method cs-uri-stem c-ip cs(User-Agent) cs(Referer) sc-status
${row(CHROME.replaceAll(" ", "+"))}
${row("AlwaysOn")}
${row("-")}`
    expect(readUaInput(log)).toMatchObject({
      agents: [
        { ua: CHROME, count: 1 },
        { ua: "AlwaysOn", count: 1 },
      ],
      skipped: 1,
      unit: "line",
    })
  })

  it("reads a json document as a whole, with its client hints", () => {
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Sec-Ch-Ua": '"Chromium";v="140", "Brave";v="140", "Not=A?Brand";v="24"',
      "Sec-Ch-Ua-Platform": '"Windows"',
      "User-Agent": CHROME,
    }
    const { agents, hints, skipped, unit } = readUaInput(JSON.stringify({ headers }, null, 2))
    expect({ agents, skipped, unit }).toEqual({
      agents: [{ ua: CHROME, count: 1 }],
      skipped: 0,
      unit: "entry",
    })
    expect(summarizeUa(CHROME, hints).lead).toBe("Brave 140 on Windows 10 or 11")
  })

  it("counts the requests of a har file", () => {
    const entries = [CHROME, "curl/8.5.0", CHROME].map((value) => ({
      request: { headers: [{ name: "User-Agent", value }] },
      response: { headers: [{ name: "server", value: "nginx/1.18.0" }] },
    }))
    const har = { log: { creator: { name: "WebInspector", version: "537.36" }, entries } }
    expect(readUaInput(JSON.stringify(har, null, 2))).toMatchObject({
      agents: [
        { ua: CHROME, count: 2 },
        { ua: "curl/8.5.0", count: 1 },
      ],
      skipped: 0,
      unit: "entry",
    })
  })

  it("reads a curl command copied from chrome on windows", () => {
    const quoted = '^\\^"Chromium^\\^";v=^\\^"140^\\^", ^\\^"Brave^\\^";v=^\\^"140^\\^"'
    const command = [
      'curl ^"https://example.com/^" ^',
      '  -H ^"accept: text/html^" ^',
      `  -H ^"sec-ch-ua: ${quoted}^" ^`,
      `  -H ^"user-agent: ${CHROME}^"`,
    ].join("\n")
    const { agents, hints } = readUaInput(command)
    expect(agents).toEqual([{ ua: CHROME, count: 1 }])
    expect(summarizeUa(CHROME, hints).lead).toBe("Brave 140 on Windows 10 or 11")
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

  it("counts the headers of several requests instead of keeping the last", () => {
    const agents = [
      { ua: CHROME, count: 2 },
      { ua: "curl/8.5.0", count: 1 },
    ]
    const lines = [CHROME, "curl/8.5.0", CHROME].map((ua) => `User-Agent: ${ua}`)
    expect(readUaInput(lines.join("\n")).agents).toEqual(agents)
    const found = lines.map((line, index) => `req.txt:${index + 1}:${line}`)
    expect(readUaInput(found.join("\n")).agents).toEqual(agents)
  })

  it("takes one unknown line at its word", () => {
    expect(readUaInput("something odd").agents).toEqual([{ ua: "something odd", count: 1 }])
    const line = `192.0.2.1 - - [05/Jan/2026:09:00:12 +0000] "GET /crawler HTTP/1.1" 200 5 "-" "-"`
    expect(readUaInput(line)).toMatchObject({ agents: [], skipped: 1 })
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
    [
      "Mozilla/5.0 (Windows NT 10.0; Microsoft Windows 10.0.22631; en-US) PowerShell/7.4.2",
      "Claims to be PowerShell 7.4.2",
      ", a script or a command line",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:115.0) Gecko/20100101 Thunderbird/115.9.0",
      "Thunderbird 115.9.0 on Linux",
      ", a computer",
    ],
    [
      "Mozilla/5.0 (compatible; Google-Site-Verification/1.0)",
      "Claims to be Google Site Verifier 1",
      " from Google, a check of who owns a site",
    ],
    [
      "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)",
      "Claims to be Google Image Proxy",
      " from Google, a fetcher for images in email",
    ],
    [
      "Mozilla/4.0 (compatible; MSIE 7.0; Windows NT 6.1; WOW64; Trident/7.0; SLCC2)",
      "Internet Explorer 11 on Windows 7",
      ", a computer",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/39.3.0.12.30.762830153 Chrome/136.0.7103.177 VR Safari/537.36",
      "Meta Quest Browser 39 on Linux",
      ", a VR headset, Meta Quest 3 or 3S",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.5060.141 CitizenFX/1.0.0.26197 Safari/537.36",
      "CitizenFX 1 on Windows 10 or 11",
      ", a computer",
    ],
    [
      "Instagram 415.0.0.36.76 Android (33/13; 320dpi; 720x1600; samsung; SM-A032M; a3core; m168; pt_BR; 874816631)",
      "Instagram 415 on Android 13",
      ", a phone, Samsung SM-A032M",
    ],
    [
      "Instagram 302.0.0.23.113 (iPhone14,2; iOS 17_0; en_US; en; scale=3.00; 1170x2532; 527350262)",
      "Instagram 302 on iOS 17.0",
      ", a phone, Apple iPhone",
    ],
    ["Pinterest for Android/11.25.0 (a52q; 13)", "Pinterest 11.25.0 on Android 13", ""],
    [
      "Pinterest for iOS/11.2 (iPhone14,5; 16.5)",
      "Pinterest 11.2 on iOS 16.5",
      ", a phone, Apple iPhone",
    ],
    [
      "com.snapchat.android/3000 (Linux; U; Android 13; en_US; SM-G991B; Build/TP1A.220624.014; Cronet/113.0.5672.61)",
      "Snapchat on Android 13",
      ", Samsung SM-G991B",
    ],
    ["MXPlayer/1.73.3/2001002183; Android/33", "MXPlayer 1.73.3 on Android", ""],
    ["HP%20Smart/519 CFNetwork/894 Darwin/17.4.0", "HP Smart 519 on an Apple system", ""],
    [
      "UCWEB/2.0 (Linux; U; Opera Mini/7.1.32052/30.3697; en-US; GT-S6812) U2/1.0.0 UCBrowser/9.0.0.366 Mobile",
      "UC Browser 9 on Linux",
      ", a phone, Samsung GT-S6812",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; PICO 4 OS5.4.0 like Quest) AppleWebKit/537.36 (KHTML, like Gecko) PicoBrowser/3.3.22 Chrome/105.0.5195.68 VR Safari/537.36 OculusBrowser/7.0",
      "PICO Browser 3.3.22 on Linux",
      ", a VR headset",
    ],
    [
      "Mozilla/5.0 (Linux; U; Android 4.0.3; en-us; KFTT Build/IML74K) AppleWebKit/535.19 (KHTML, like Gecko) Silk/3.4 Mobile Safari/535.19",
      "Amazon Silk 3.4 on Android 4.0.3",
      ", a tablet, Amazon Kindle Fire HD 7",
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
  it.each([
    ["Feedly/1.0 (+http://www.feedly.com/fetcher.html; like FeedFetcher-Google)", "Feedly 1.0"],
    ["TelegramBot (like TwitterBot)", "TelegramBot "],
    [
      "serpstatbot/1.0 (advanced backlink tracking bot; curl/7.58.0; http://serpstatbot.com/; abuse@serpstatbot.com)",
      "serpstatbot 1.0",
    ],
    [
      "Mozilla/5.0 (compatible; Let's Encrypt validation server; +https://www.letsencrypt.org)",
      "Let's Encrypt ",
    ],
    ["ELB-HealthChecker/2.0", "ELB-HealthChecker 2.0"],
    ["kube-probe/1.27", "kube-probe 1.27"],
    [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amzn-User/0.1) Chrome/119.0.6045.214 Safari/537.36",
      "Amzn-User 0.1",
    ],
    [
      "Mozilla/5.0 (Linux; Android 11; Pixel 2; DuplexWeb-Google/1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.193 Mobile Safari/537.36",
      "DuplexWeb-Google 1.0",
    ],
    ["Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)", "UptimeRobot 2.0"],
  ])("goes by the name a client gives itself: %s", (ua, name) => {
    expect(parseUa(ua).isBot).toBe(true)
    const found = claim(ua)
    expect(`${found?.name} ${found?.version}`).toBe(name)
  })

  it("names the operator and how to check", () => {
    expect(
      claim(
        "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.6422.76 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
      )
    ).toMatchObject({
      name: "Googlebot",
      version: "2.1",
      operator: "Google",
      check: { domains: ["googlebot.com", "google.com", "gae.googleusercontent.com"] },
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
