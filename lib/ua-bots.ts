import { ownWords, type UaReport } from "@/lib/ua-parse"

// how the operator says to tell the real one from a copy
export type BotCheck = { domains: string[] } | { list: string } | { asn: string }

export interface KnownBot {
  name: string
  operator?: string
  does: string
  check?: BotCheck
}

const SEARCH = "a search crawler"
const TRAINING = "a crawler that collects text for AI models"
const ANSWERS = "a fetcher for pages an AI assistant was asked about"
const PREVIEW = "a fetcher for link previews"
const SEO = "a crawler for marketing data"
const SCAN = "an internet-wide scanner"
const CLIENT = "a command line client"
const LIBRARY = "a programming library"
const APP_LIBRARY = "a library, often inside an Android app"
const UPTIME = "an uptime monitor"

// a rented google server ends in bc.googleusercontent.com, so only this part of it counts
const google = { domains: ["googlebot.com", "google.com", "gae.googleusercontent.com"] }
const bing = { domains: ["search.msn.com"] }
const yandex = { domains: ["yandex.ru", "yandex.net", "yandex.com"] }
const baidu = { domains: ["baidu.com", "baidu.jp"] }
const anthropic = { list: "https://claude.com/crawling/bots.json" }
const meta = { asn: "AS32934" }
const amazon = (file: string) => ({
  list: `https://amzndevresources.com/amazonbot/${file}-ip-addresses.json`,
})

type Row = [token: string, name: string, operator: string, does: string, check?: BotCheck]

// the first token found wins, so the narrower name comes first
const BOTS: Row[] = [
  // google adds this to whatever name the app gives itself
  ["appengine-google", "Google App Engine", "Google", "an app that runs at Google", google],
  ["google-inspectiontool", "Google-InspectionTool", "Google", "a tester for site owners", google],
  ["storebot-google", "Storebot-Google", "Google", "a crawler for Google Shopping", google],
  ["adsbot-google", "AdsBot-Google", "Google", "a checker of the pages behind ads", google],
  ["mediapartners-google", "Mediapartners-Google", "Google", "a crawler for AdSense", google],
  ["googleother", "GoogleOther", "Google", "a crawler for research", google],
  ["googlebot", "Googlebot", "Google", SEARCH, google],
  ["googleimageproxy", "Google Image Proxy", "Google", "a fetcher for images in email", google],
  ["google-read-aloud", "Google Read Aloud", "Google", "a fetcher for pages read aloud", google],
  ["google-agent", "Google-Agent", "Google", "an AI agent acting for a person", google],
  [
    "google-gemininotebook",
    "Gemini Notebook",
    "Google",
    "a fetcher for a person's sources",
    google,
  ],
  ["google-notebooklm", "NotebookLM", "Google", "a fetcher for a person's sources", google],
  ["google-pinpoint", "Google Pinpoint", "Google", "a fetcher for a person's sources", google],
  ["google-lens", "Google Lens", "Google", "a fetcher for a person's search", google],
  ["google web preview", "Google Web Preview", "Google", PREVIEW, google],
  ["googlemessages", "Google Messages", "Google", PREVIEW, google],
  ["googleweblight", "Google Web Light", "Google", "a fetcher for lighter copies of pages", google],
  ["google favicon", "Google Favicon", "Google", "a fetcher for site icons", google],
  [
    "google-site-verification",
    "Google Site Verifier",
    "Google",
    "a check of who owns a site",
    google,
  ],
  ["google-apps-script", "Google Apps Script", "Google", "a script that a person wrote", google],
  ["googledocs", "GoogleDocs", "Google", "a fetcher for Google Sheets", google],
  ["google-cws", "Google-CWS", "Google", "a fetcher for the Chrome Web Store", google],
  ["playstore-google", "PlayStore-Google", "Google", "a checker of links in app listings", google],
  ["feedfetcher-google", "FeedFetcher-Google", "Google", "a fetcher for news feeds", google],
  ["googleproducer", "GoogleProducer", "Google", "a fetcher for news feeds", google],
  [
    "google-calendar-importer",
    "Google-Calendar-Importer",
    "Google",
    "a fetcher for calendars",
    google,
  ],
  ["google-cloud-tasks", "Google-Cloud-Tasks", "Google", "a sender of tasks an app set up", google],
  ["apis-google", "APIs-Google", "Google", "a sender of notifications to apps", google],
  [
    "google-cloudvertexbot",
    "Google-CloudVertexBot",
    "Google",
    "a crawler for AI agents of site owners",
    google,
  ],
  ["google-safety", "Google-Safety", "Google", "a crawler that looks for malware", google],
  ["pageburst", "pageburst", "Google", "a checker of the pages behind ads", google],
  ["duplexweb-google", "DuplexWeb-Google", "Google", "a visitor for Duplex on the web", google],
  ["adidxbot", "AdIdxBot", "Microsoft", "a checker of the pages behind ads", bing],
  ["bingpreview", "BingPreview", "Microsoft", "a fetcher for page snapshots", bing],
  ["bingbot", "Bingbot", "Microsoft", SEARCH, bing],
  [
    "duckduckbot",
    "DuckDuckBot",
    "DuckDuckGo",
    SEARCH,
    { list: "https://duckduckgo.com/duckduckbot.json" },
  ],
  [
    "duckassistbot",
    "DuckAssistBot",
    "DuckDuckGo",
    ANSWERS,
    { list: "https://duckduckgo.com/duckassistbot.json" },
  ],
  ["yandexbot", "YandexBot", "Yandex", SEARCH, yandex],
  ["yandex", "", "Yandex", "a crawler for one of its services", yandex],
  ["baiduspider", "Baiduspider", "Baidu", SEARCH, baidu],
  ["seznambot", "SeznamBot", "Seznam", SEARCH, { domains: ["seznam.cz"] }],
  ["petalbot", "PetalBot", "Huawei", SEARCH, { domains: ["petalsearch.com"] }],
  ["applebot", "Applebot", "Apple", SEARCH, { domains: ["applebot.apple.com"] }],
  ["gptbot", "GPTBot", "OpenAI", TRAINING, { list: "https://openai.com/gptbot.json" }],
  [
    "chatgpt-user",
    "ChatGPT-User",
    "OpenAI",
    ANSWERS,
    { list: "https://openai.com/chatgpt-user.json" },
  ],
  [
    "oai-searchbot",
    "OAI-SearchBot",
    "OpenAI",
    SEARCH,
    { list: "https://openai.com/searchbot.json" },
  ],
  ["claudebot", "ClaudeBot", "Anthropic", TRAINING, anthropic],
  ["claude-searchbot", "Claude-SearchBot", "Anthropic", SEARCH, anthropic],
  ["claude-user", "Claude-User", "Anthropic", ANSWERS, anthropic],
  [
    "perplexitybot",
    "PerplexityBot",
    "Perplexity",
    SEARCH,
    { list: "https://www.perplexity.com/perplexitybot.json" },
  ],
  [
    "perplexity-user",
    "Perplexity-User",
    "Perplexity",
    ANSWERS,
    { list: "https://www.perplexity.com/perplexity-user.json" },
  ],
  [
    "mistralai-user",
    "MistralAI-User",
    "Mistral AI",
    ANSWERS,
    { list: "https://mistral.ai/mistralai-user-ips.json" },
  ],
  ["ccbot", "CCBot", "Common Crawl", TRAINING, { domains: ["crawl.commoncrawl.org"] }],
  ["amazonbot", "Amazonbot", "Amazon", TRAINING, amazon("amazonbot")],
  ["amzn-searchbot", "Amzn-SearchBot", "Amazon", SEARCH, amazon("searchbot")],
  ["amzn-user", "Amzn-User", "Amazon", ANSWERS, amazon("amznuser")],
  ["bytespider", "Bytespider", "ByteDance", TRAINING],
  ["meta-externalagent", "meta-externalagent", "Meta", TRAINING, meta],
  ["meta-externalfetcher", "meta-externalfetcher", "Meta", ANSWERS, meta],
  ["facebookexternalhit", "facebookexternalhit", "Meta", PREVIEW, meta],
  ["facebookcatalog", "facebookcatalog", "Meta", "a fetcher for shop catalogs", meta],
  ["twitterbot", "Twitterbot", "X", PREVIEW],
  ["linkedinbot", "LinkedInBot", "LinkedIn", PREVIEW, { domains: ["linkedin.com"] }],
  ["slackbot", "Slackbot", "Slack", PREVIEW],
  ["discordbot", "Discordbot", "Discord", PREVIEW],
  ["telegrambot", "TelegramBot", "Telegram", PREVIEW],
  ["feedly", "Feedly", "Feedly", "a fetcher for news feeds"],
  ["let's encrypt", "Let's Encrypt", "Let's Encrypt", "the server that checks who controls a site"],
  ["archive.org_bot", "archive.org_bot", "the Internet Archive", "a web archiver"],
  ["ahrefs", "AhrefsBot", "Ahrefs", SEO, { domains: ["ahrefs.com", "ahrefs.net"] }],
  ["semrushbot", "SemrushBot", "Semrush", SEO, { domains: ["bot.semrush.com"] }],
  ["mj12bot", "MJ12bot", "Majestic", SEO],
  ["dotbot", "DotBot", "Moz", SEO],
  ["dataforseobot", "DataForSeoBot", "DataForSEO", SEO],
  ["elb-healthchecker", "ELB-HealthChecker", "", "a health check from an AWS load balancer"],
  ["kube-probe", "kube-probe", "", "a health check from Kubernetes"],
  ["uptimerobot", "UptimeRobot", "", UPTIME],
  ["pingdom", "Pingdom", "", UPTIME],
  ["statuscake", "StatusCake", "", UPTIME],
  ["site24x7", "Site24x7", "", UPTIME],
  ["censysinspect", "CensysInspect", "Censys", SCAN],
  ["expanse", "Expanse", "Palo Alto Networks", SCAN],
  ["internetmeasurement", "InternetMeasurement", "", SCAN],
  ["zgrab", "zgrab", "", SCAN],
  ["masscan", "masscan", "", "a port scanner"],
  ["nmap", "Nmap", "", "a port scanner"],
  ["nuclei", "Nuclei", "", "a vulnerability scanner"],
  ["wpscan", "WPScan", "", "a vulnerability scanner for WordPress"],
  ["headlesschrome", "HeadlessChrome", "", "Chrome driven by a script"],
  ["lighthouse", "Lighthouse", "", "a page speed test"],
  ["curl/", "curl", "", CLIENT],
  ["wget", "Wget", "", CLIENT],
  ["powershell/", "PowerShell", "", "a script or a command line"],
  ["postmanruntime", "Postman", "", "an API testing app"],
  ["insomnia", "Insomnia", "", "an API testing app"],
  ["scrapy", "Scrapy", "", "a crawling library"],
  ["python-requests", "python-requests", "", LIBRARY],
  ["python-urllib", "Python-urllib", "", LIBRARY],
  ["aiohttp", "aiohttp", "", LIBRARY],
  ["go-http-client", "Go-http-client", "", LIBRARY],
  ["apache-httpclient", "Apache-HttpClient", "", LIBRARY],
  ["okhttp", "okhttp", "", APP_LIBRARY],
  ["axios/", "axios", "", LIBRARY],
  ["node-fetch", "node-fetch", "", LIBRARY],
  ["undici", "undici", "", LIBRARY],
  ["java/", "Java", "", LIBRARY],
]

const TOOLS = [CLIENT, LIBRARY, APP_LIBRARY]

export interface BotClaim extends KnownBot {
  version: string
}

/** the program an automated client names itself as; null for a person's browser */
export function botClaim(ua: string, report: UaReport): BotClaim | null {
  if (!report.isBot) return null
  const text = ownWords(ua)
  // "serpstatbot/1.0 (curl/7.58.0)" has said who it is before it names its parts
  const opening = /^[a-z\d][\w.-]*bot\b[\w.-]*/i.exec(text)?.[0] ?? text
  const row = BOTS.find(([token]) => opening.toLowerCase().includes(token))
  if (!row) {
    const { name, version } = report.browser
    return {
      name: name === "Unknown" ? "an automated client" : name,
      version,
      does: name === "Unknown" ? "" : "an automated client",
    }
  }
  const [token, name, operator, does, check] = row
  const program = /^(?!Mozilla)([a-z][\w.!-]*)\/v?(\d+(?:\.\d+)*)/i.exec(text)
  if (program && TOOLS.includes(does) && !program[0].toLowerCase().startsWith(token))
    return { name: program[1], version: program[2], does: `a program that uses ${name}` }
  const at = text.toLowerCase().indexOf(token)
  const after = text.slice(at + token.replace("/", "").length)
  const version = /^[^\s/;()]*[/ ]v?(\d+(?:\.\d+)*)/.exec(after)?.[1] ?? ""
  const written = /^[^\s/;()]+/.exec(text.slice(at))?.[0] ?? ""
  return { name: name || written, version, operator: operator || undefined, does, check }
}
