import type { UaReport } from "@/lib/ua-parse"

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
const UPTIME = "an uptime monitor"

const google = { domains: ["googlebot.com", "google.com", "googleusercontent.com"] }
const bing = { domains: ["search.msn.com"] }
const yandex = { domains: ["yandex.ru", "yandex.net", "yandex.com"] }
const baidu = { domains: ["baidu.com", "baidu.jp"] }
const anthropic = { list: "https://claude.com/crawling/bots.json" }
const meta = { asn: "AS32934" }

type Row = [token: string, name: string, operator: string, does: string, check?: BotCheck]

// the first token found wins, so the narrower name comes first
const BOTS: Row[] = [
  ["google-inspectiontool", "Google-InspectionTool", "Google", "a tester for site owners", google],
  ["storebot-google", "Storebot-Google", "Google", "a crawler for Google Shopping", google],
  ["adsbot-google", "AdsBot-Google", "Google", "a checker of the pages behind ads", google],
  ["mediapartners-google", "Mediapartners-Google", "Google", "a crawler for AdSense", google],
  ["googleother", "GoogleOther", "Google", "a crawler for research", google],
  ["googlebot", "Googlebot", "Google", SEARCH, google],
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
  ["yandex", "YandexBot", "Yandex", SEARCH, yandex],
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
  ["amazonbot", "Amazonbot", "Amazon", TRAINING, { domains: ["crawl.amazonbot.amazon"] }],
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
  ["archive.org_bot", "archive.org_bot", "the Internet Archive", "a web archiver"],
  ["ahrefs", "AhrefsBot", "Ahrefs", SEO, { domains: ["ahrefs.com", "ahrefs.net"] }],
  ["semrushbot", "SemrushBot", "Semrush", SEO, { domains: ["bot.semrush.com"] }],
  ["mj12bot", "MJ12bot", "Majestic", SEO],
  ["dotbot", "DotBot", "Moz", SEO],
  ["dataforseobot", "DataForSeoBot", "DataForSEO", SEO],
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
  ["postmanruntime", "Postman", "", "an API testing app"],
  ["insomnia", "Insomnia", "", "an API testing app"],
  ["scrapy", "Scrapy", "", "a crawling library"],
  ["python-requests", "python-requests", "", LIBRARY],
  ["python-urllib", "Python-urllib", "", LIBRARY],
  ["aiohttp", "aiohttp", "", LIBRARY],
  ["go-http-client", "Go-http-client", "", LIBRARY],
  ["apache-httpclient", "Apache-HttpClient", "", LIBRARY],
  ["okhttp", "okhttp", "", "a library, often inside an Android app"],
  ["axios/", "axios", "", LIBRARY],
  ["node-fetch", "node-fetch", "", LIBRARY],
  ["undici", "undici", "", LIBRARY],
  ["java/", "Java", "", LIBRARY],
]

export interface BotClaim extends KnownBot {
  version: string
}

/** the program an automated client names itself as; null for a person's browser */
export function botClaim(ua: string, report: UaReport): BotClaim | null {
  if (!report.isBot) return null
  const lower = ua.toLowerCase()
  const row = BOTS.find(([token]) => lower.includes(token))
  if (!row) {
    const { name, version } = report.browser
    return {
      name: name === "Unknown" ? "an automated client" : name,
      version,
      does: name === "Unknown" ? "" : "an automated client",
    }
  }
  const [token, name, operator, does, check] = row
  const after = ua.slice(lower.indexOf(token) + token.replace("/", "").length)
  const version = /^[^\s/;()]*[/ ]v?(\d+(?:\.\d+)*)/.exec(after)?.[1] ?? ""
  return { name, version, operator: operator || undefined, does, check }
}
