// bowser (MIT, 7.9kB) owns browser/os/engine detection; ua-parser-js v2 is AGPL-3.0 and this
// repo is MIT. bots, in-app webviews and non-Apple device models are ours because bowser has none.

import Bowser from "bowser"

export interface UaClientHints {
  platform?: string
  platformVersion?: string
  model?: string
  mobile?: boolean
  architecture?: string
  bitness?: string
  brands?: { brand: string; version: string }[]
  fullVersionList?: { brand: string; version: string }[]
}

export type UaDeviceType =
  "desktop" | "mobile" | "tablet" | "tv" | "headset" | "console" | "bot" | "unknown"

export interface UaReport {
  browser: { name: string; version: string }
  os: { name: string; version: string }
  engine: { name: string; version: string }
  device: { type: UaDeviceType; vendor: string; model: string }
  isBot: boolean
  isMobile: boolean
  isTablet: boolean
  isDesktop: boolean
  /** what else the string gives away, or leaves out */
  notes: string[]
  /** true when the OS version cannot be pinned down from this input alone */
  osVersionAmbiguous: boolean
  /** why it is ambiguous, or how it was resolved */
  precisionNote: string | null
  usedClientHints: boolean
}

// explicit names carry most of the weight; the generic pattern below only fires
// on a token boundary so device brands like "CUBOT NOTE 20" are not swept in.
const BOT_NAMES = [
  "googlebot",
  "google-inspectiontool",
  "storebot-google",
  "mediapartners-google",
  "adsbot-google",
  "apis-google",
  "feedfetcher-google",
  "feedly",
  "appengine-google",
  "playstore-google",
  "duplexweb-google",
  "google-agent",
  "google-read-aloud",
  "google-gemininotebook",
  "google-notebooklm",
  "google-site-verification",
  "google-apps-script",
  "google-cws",
  "google-safety",
  "google-lens",
  "google-pinpoint",
  "google-cloud-tasks",
  "google-calendar-importer",
  "google-analytics-postbacks",
  "google-edu",
  "google web preview",
  "google favicon",
  "googleimageproxy",
  "googledocs",
  "googlemessages",
  "googleproducer",
  "googleweblight",
  "pageburst",
  "bingbot",
  "bingpreview",
  "adidxbot",
  "msnbot",
  "yandexbot",
  "yandeximages",
  "baiduspider",
  "duckduckbot",
  "duckduckgo-favicons-bot",
  "exabot",
  "seznambot",
  "yeti/",
  "petalbot",
  "applebot",
  "facebookexternalhit",
  "facebookcatalog",
  "facebot",
  "meta-externalagent",
  "twitterbot",
  "linkedinbot",
  "slackbot",
  "slack-imgproxy",
  "discordbot",
  "telegrambot",
  "skypeuripreview",
  "redditbot",
  "embedly",
  "quora link preview",
  "vkshare",
  "outbrain",
  "nuzzel",
  "gptbot",
  "chatgpt-user",
  "oai-searchbot",
  "claudebot",
  "claude-web",
  "claude-user",
  "claude-searchbot",
  "anthropic-ai",
  "perplexitybot",
  "perplexity-user",
  "googleother",
  "google-cloudvertexbot",
  "meta-externalfetcher",
  "duckassistbot",
  "mistralai-user",
  "archive.org_bot",
  "censysinspect",
  "internetmeasurement",
  "expanse",
  "ccbot",
  "bytespider",
  "amazonbot",
  "amzn-searchbot",
  "amzn-user",
  "youbot",
  "diffbot",
  "omgili",
  "timpibot",
  "img2dataset",
  "semrushbot",
  "ahrefsbot",
  "ahrefssiteaudit",
  "mj12bot",
  "dotbot",
  "blexbot",
  "dataforseobot",
  "seokicks",
  "screaming frog",
  "sitebulb",
  "barkrowler",
  "zoominfobot",
  "serpstatbot",
  "headlesschrome",
  "phantomjs",
  "puppeteer",
  "playwright",
  "selenium",
  "webdriver",
  "chrome-lighthouse",
  "lighthouse",
  "pagespeed",
  "gtmetrix",
  "pingdom",
  "uptimerobot",
  "statuscake",
  "site24x7",
  "newrelicpinger",
  "kube-probe",
  "let's encrypt",
  "datadog",
  "prerender",
  "w3c_validator",
  "validator.nu",
  "curl/",
  "wget",
  "libcurl",
  "powershell/",
  "python-requests",
  "python-urllib",
  "aiohttp",
  "httpx",
  "scrapy",
  "go-http-client",
  "apache-httpclient",
  "okhttp",
  "axios/",
  "node-fetch",
  "undici",
  "guzzlehttp",
  "libwww-perl",
  "postmanruntime",
  "insomnia",
  "restsharp",
  "zgrab",
  "masscan",
  "nmap",
  "nuclei",
  "wpscan",
]

// CUBOT makes phones; feature phones write "Java/ASVM", so java needs its version
const GENERIC_BOT_RE =
  /(?<!\bcu)bot(?:[/;)\]-]|$| (?:[(+]|Mozilla\/))|compatible;\s*[a-z][\w.-]*bot\b|(?:crawler|spider|scraper|archiver|fetcher)\b|\bcrawl\b|\bslurp\b|\bmonitoring\b|health[- ]?check|\bjava\/\d/i

// a browser gives no contact address, adds nothing to "like Gecko", and names the system it runs on
const DECLARED_CLIENT_RE =
  /^Mozilla\/.*\+ ?https?:\/\/|\(compatible; ?(?!MSIE)[^()]*https?:\/\/|\).*\(compatible; ?(?!MSIE)\w|\bKHTML, ?like Gecko(?:;|\); compatible;)|^Mozilla\/5\.0 \(compatible; ?(?!MSIE|Konqueror)[^;()]+\)$/i

// these tokens serve both a link-preview fetcher and an in-app browser, so an unconditional
// bot match reported every Pinterest, WhatsApp, NAVER and Sogou user as a crawler
const AMBIGUOUS_BOT_NAMES = ["pinterest/", "whatsapp/", "naver", "sogou", "yahoo"]

// a fetcher does not carry a rendering engine token; an in-app browser does
const BROWSER_SHAPE = /AppleWebKit\/|\bGecko\/|\bTrident\/|\bPresto\//i

function looksLikeBrowser(ua: string): boolean {
  return BROWSER_SHAPE.test(ua)
}

/** true for the bare name of a known client, which some crawlers send without a version */
export function isKnownClientName(text: string): boolean {
  const lower = text.toLowerCase()
  return BOT_NAMES.some(
    (name) =>
      lower.startsWith(name) && /^(?![a-z])[\w.-]*(?:$| ?[/(;+])/.test(lower.slice(name.length))
  )
}

export function isBotUserAgent(ua: string): boolean {
  const lower = ua.toLowerCase()
  if (BOT_NAMES.some((name) => lower.includes(name))) return true
  if (GENERIC_BOT_RE.test(ua) || DECLARED_CLIENT_RE.test(ua)) return true
  if (AMBIGUOUS_BOT_NAMES.some((name) => lower.includes(name))) return !looksLikeBrowser(ua)
  return false
}

/** the text without the names it only mentions: "like FeedFetcher-Google", links and mailboxes */
export const ownWords = (ua: string) =>
  ua.replace(/\blike (?!Gecko)[\w-]+|https?:\/\/[^\s;()]+|(?<![\w.+-])[\w.+-]+@[\w.-]+/gi, "")

// what follows "compatible;" or "like Gecko;" is the program's own name for itself
const DECLARED =
  /(?:\bcompatible; *|like Gecko; ?(?!compatible))(?!(?:MSIE|MS IE|Mozilla|Firefox|Konqueror|Linux|Windows|X11|Macintosh|RISC OS|iPhone|iPad|iOS|Android|U)\b)([\w.!'-]+(?: [a-z][\w.!'-]*)*)(?:[/ ]v?([\d.]+)[^;,()]*)?(?=\s*(?:[;,()+/]|- |$))/i
const BOT_WORD =
  /(?<![\w.-])(?!(?:robot|web-?crawler|user-?agent)\b)([a-z0-9][a-z0-9._-]*(?:bot|crawler|spider|fetcher|fetch|hit|preview|agent)(?:-[\w.-]*\w)?)(?!\.?[a-z])[/ ]?v?([\d.]+)?/i
// "Mozilla/5.0" opens nearly every string, so the program is what is named after it
const AFTER_MOZILLA =
  /^(?:Mozilla\/[\d.]+ ?)?(?:\([^()]*\) ?)?(?:Gecko\/\d+ )?(?!Mozilla|[A-Za-z]*Web[Kk]it|Gecko|KHTML|Version|Ubuntu|SymbianOS)([\w%][\w.%-]*)\/([\d.]+)/
const OPENING = /^(?!Mozilla)([a-z][\w.!'&-]*(?: (?!Mozilla)[\w.!'&-]+){1,3})\/v?(\d[\d.]*)/i
const OPENING_WORDS =
  /^(?!Mozilla)[a-z][\w.!'&-]*(?: [\w.!'&-]+){0,6}?(?= ?(?:[;,(+/|]| - |Mozilla|$))/i

function knownToken(text: string): { name: string; version: string } | null {
  const lower = text.toLowerCase()
  const token = BOT_NAMES.find((name) => lower.includes(name))
  if (!token) return null
  const at = lower.indexOf(token)
  const name = text.slice(at, at + token.length).replace(/\/$/, "")
  const version = /^[^\s/;()]*[/ ]v?([\d.]+)/.exec(text.slice(at + name.length))?.[1]
  return { name, version: version ?? "" }
}

// apple's networking writes the app's name as it would stand in a link, "HP%20Smart"
export function unescaped(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** the program a string names itself as, e.g. GPTBot 1.2, curl 8.4.0 */
function botIdentity(ua: string): { name: string; version: string } | null {
  const text = ownWords(ua)
  const word = BOT_WORD.exec(text)
  const read = (named: RegExpExecArray | null) =>
    named && { name: named[1], version: named[2] ?? "" }
  if (word?.index === 0) return read(word)
  const opening = text.startsWith("Mozilla/") ? null : programIdentity(text)
  return read(DECLARED.exec(text)) ?? opening ?? read(word) ?? knownToken(text)
}

function programIdentity(ua: string): { name: string; version: string } | null {
  const tool = AFTER_MOZILLA.exec(ua) ?? OPENING.exec(ua)
  return tool && { name: unescaped(tool[1]), version: tool[2] }
}

// "Google Chrome" and "Chrome" are the same brand; "Chromium" is not
function sameBrand(brand: string, name: string): boolean {
  const norm = (value: string) =>
    value
      .toLowerCase()
      .replace(/^(google|microsoft)\s+/, "")
      .replace(/\s+/g, "")
  const a = norm(brand)
  const b = norm(name)
  return a === b || a.includes(b) || b.includes(a)
}

// brand tokens bowser reports as plain Chrome/Safari
const BRAND_OVERRIDES: { re: RegExp; name: string }[] = [
  { re: /\bBrave\/([\d.]+)/i, name: "Brave" },
  { re: /\bVivaldi\/([\d.]+)/i, name: "Vivaldi" },
  { re: /\bDuckDuckGo\/([\d.]+)/i, name: "DuckDuckGo" },
  { re: /\bYaBrowser\/([\d.]+)/i, name: "Yandex Browser" },
  // its light version also writes Opera Mini
  { re: /\bUCMini\/([\d.]+)/i, name: "UC Browser Mini" },
  { re: /\bUCBrowser\/([\d.]+)/i, name: "UC Browser" },
  { re: /\bOpera Mini\/([\d.]+)/i, name: "Opera Mini" },
  { re: /\bHuaweiBrowser\/([\d.]+)/i, name: "Huawei Browser" },
  { re: /\bAvast(?:SecureBrowser)?\/([\d.]+)/, name: "Avast Secure Browser" },
  { re: /\bAlohaBrowser\/([\d.]+)/i, name: "Aloha Browser" },
  // also carries OculusBrowser
  { re: /\bPicoBrowser\/([\d.]+)/i, name: "PICO Browser" },
  // older ones carry a SamsungBrowser token as well
  { re: /\bOculusBrowser\/([\d.]+)/i, name: "Meta Quest Browser" },
  { re: /\bWolvic\/([\d.]+)/i, name: "Wolvic" },
  { re: /\bSamsungBrowser\/([\d.]+)/i, name: "Samsung Internet" },
  { re: /\bOPR\/([\d.]+)/i, name: "Opera" },
  { re: /\bOPX\/([\d.]+)/i, name: "Opera GX" },
  { re: /\bKonqueror\/([\d.]+)/i, name: "Konqueror" },
  { re: /\bElectron\/([\d.]+)/i, name: "Electron" },
  { re: /\bCitizenFX\/([\d.]+)/i, name: "CitizenFX" },
  { re: /\bNintendoBrowser\/([\d.]+)/i, name: "Nintendo Browser" },
  { re: /\bThunderbird\/([\d.]+)/i, name: "Thunderbird" },
  {
    re: /\b(?:Microsoft Outlook(?: Mail)? |Outlook-iOS(?:-Android)?\/|MacOutlook\/)([\d.]+)/i,
    name: "Microsoft Outlook",
  },
]
const MAIL_APPS = ["Thunderbird", "Microsoft Outlook"]

const IN_APP: { re: RegExp; name: string }[] = [
  { re: /\bFBAN\/(?:Messenger|Orca)|\bFB_IAB\/(?:Messenger|Orca)/i, name: "Messenger" },
  { re: /FBAN|FBAV|FB_IAB|FBIOS/i, name: "Facebook" },
  { re: /\bInstagram\b/i, name: "Instagram" },
  { re: /\bLine\/|\bLIFF\b/i, name: "LINE" },
  { re: /musical_ly|BytedanceWebview|\bTikTok\b/i, name: "TikTok" },
  { re: /Snapchat/i, name: "Snapchat" },
  { re: /Twitter for/i, name: "X/Twitter" },
  { re: /\bGSA\/([\d.]+)/i, name: "Google app" },
  { re: /\bPinterest\b/i, name: "Pinterest" },
  { re: /\bPhantom\/(?:ios|android)\//i, name: "Phantom" },
]

// words that only hold a browser's name, which is enough for bowser to answer Tizen or Opera
const LOOKALIKES = /citizen(?:fx)?|\bPhantom\/(?=ios|android|V\d)|\bElectronics\b|\boperated\b/gi

const DEVICE_MODELS: { re: RegExp; vendor: string }[] = [
  { re: /\b(SM-[A-Z0-9]+)\b/i, vendor: "Samsung" },
  { re: /\b(GT-[A-Z][A-Z0-9]+)\b/i, vendor: "Samsung" },
  { re: /\b(Pixel\b(?:\s+(?:[\dA-Za-z]+|\(5G\)))*)/i, vendor: "Google" },
  { re: /\b(Nexus\s+[\dA-Za-z]+)\b/i, vendor: "Google" },
  { re: /\b(ONEPLUS\s*[A-Z0-9]+)\b/i, vendor: "OnePlus" },
  // the two brands share one numbering, so the number alone does not say which
  { re: /\b(CPH\d{4})\b/i, vendor: "OPPO or OnePlus" },
  { re: /\b(Redmi[\w\s]*|POCO[\w\s]*|Mi\s+\d+[\w\s]*)\b/i, vendor: "Xiaomi" },
  { re: /\b(moto\s+(?:[\w\s+.-]|\([^()]*\))+|XT\d{4}-\d+)/i, vendor: "Motorola" },
  { re: /\b(LM-[A-Z][A-Z0-9]+)\b/i, vendor: "LG" },
  { re: /\bNokia\s+([\w.]+(?:\s+\w+)*)/i, vendor: "Nokia" },
  { re: /\bHUAWEI\s+([\w+-]+(?:\s+[\w+-]+)*)/i, vendor: "Huawei" },
]

// the model an android browser names, which can hold words like Focus, Spider or iPad of its own
const ANDROID_MODEL =
  /(\(Linux;[^()]*?Andr[o0]id(?: [\d.]+)?;(?: [a-z]{2}[-_][a-z]{2};)?) ?((?:[^;/()]|\([^()]*\))+?)(?= Build\/|;|\))/i
// google's device list and amazon's guide for fire tv; a bare "TV" is also in names of phones
const TV_MODEL =
  /\b[Tt][Vv]\b|(?:[a-z]{2}|\dK)TV(?:\d|\b)|\bSTB\b|\bStreaming\b|^(?:BRAVIA|Chromecast|AFT[A-Z]|AI PONT|M[Ii](?:TV|BOX)|TPM\d{3}|ATV R\d)/
const FIRE_TABLET = /^KF[A-Z]{2}/

function namedDevice(ua: string, model: string): UaDeviceType | null {
  if (/\b(?:OculusBrowser|PicoBrowser|Wolvic)\//.test(ua)) return "headset"
  if (/\([^)]*\b(?:Xbox|PlayStation|Nintendo)\b/i.test(ua)) return "console"
  if (TV_MODEL.test(model) || /\bDeviceType\/(?:Chromecast|AndroidTV)\b/.test(ua)) return "tv"
  // any other cast device can be a speaker, a screen or a tv
  if (/\bCrKey\//.test(ua)) return "unknown"
  return FIRE_TABLET.test(model) ? "tablet" : null
}

export const APP_NOTE = "An app made this request, not a browser."

// per microsoft's UA-CH guidance: platformVersion 13+ means windows 11
function windowsFromPlatformVersion(platformVersion: string): string | null {
  const major = Number.parseInt(platformVersion.split(".")[0] ?? "", 10)
  if (Number.isNaN(major)) return null
  if (major >= 13) return "11"
  if (major >= 1) return "10"
  return "8.1 or earlier"
}

function emptyReport(): UaReport {
  return {
    browser: { name: "Unknown", version: "" },
    os: { name: "Unknown", version: "" },
    engine: { name: "Unknown", version: "" },
    device: { type: "unknown", vendor: "", model: "" },
    isBot: false,
    isMobile: false,
    isTablet: false,
    isDesktop: false,
    notes: [],
    osVersionAmbiguous: false,
    precisionNote: null,
    usedClientHints: false,
  }
}

export function parseUa(ua: string, hints?: UaClientHints): UaReport {
  const report = emptyReport()
  const trimmed = ua.trim()
  if (!trimmed) return report

  const model = ANDROID_MODEL.exec(trimmed)?.[2] ?? ""
  // "Mobile" and "Tablet" can stand where the model goes, and bowser knows KFTT by its real name
  const plain = (
    /\b(?:mobile|tablet|KFTT)\b/i.test(model) ? trimmed : trimmed.replace(ANDROID_MODEL, "$1")
  ).replace(LOOKALIKES, "")
  const bot = isBotUserAgent(plain)

  let parsed: Bowser.Parser.ParsedResult | null = null
  try {
    parsed = Bowser.parse(plain)
  } catch {
    parsed = null
  }

  report.browser = {
    name: parsed?.browser.name || "Unknown",
    version: parsed?.browser.version || "",
  }
  report.engine = {
    name: parsed?.engine.name || "Unknown",
    version: parsed?.engine.version || "",
  }
  report.os = { name: parsed?.os.name || "Unknown", version: parsed?.os.version || "" }
  report.device = {
    type: (parsed?.platform.type as UaDeviceType) || "unknown",
    vendor: parsed?.platform.vendor || "",
    model: parsed?.platform.model || "",
  }

  report.device.type = namedDevice(trimmed, model) ?? report.device.type

  const known = IN_APP.find(({ re }) => re.test(trimmed))
  // ios, macos and the watch all write CFNetwork and Darwin
  const apple = /\bCFNetwork\/\d.* Darwin\//.test(trimmed)
  const nameless =
    (report.browser.name === "Android Browser" && !looksLikeBrowser(trimmed)) ||
    (apple && !/^(?:Safari|Microsoft Edge)$/.test(report.browser.name))
  // a page inside an app opens with Mozilla, and the app's own requests open with its name
  const app = nameless || (known !== undefined && !bot && !trimmed.startsWith("Mozilla/"))
  // android's own http client and most apps name the system, but no browser engine and no "Mobile"
  if (nameless && !apple && report.device.type === "tablet") report.device.type = "unknown"
  if (app || /^Mozilla *$|\//.test(report.browser.name))
    report.browser = { name: "Unknown", version: "" }
  if (app && known) {
    const version = /(?:FBAV|Instagram|LINE|Snapchat|Pinterest[ \w]*)[/ ](\d[\d.]*)/i.exec(trimmed)
    report.browser = { name: known.name, version: version?.[1] ?? "" }
  }

  // brand tokens bowser folds into Chrome/Safari
  for (const { re, name } of BRAND_OVERRIDES) {
    const match = trimmed.match(re)
    if (match) {
      report.browser = { name, version: match[1] || report.browser.version }
      break
    }
  }

  if (apple && report.os.name === "Unknown") report.os.name = "an Apple system"

  if ((app && !bot) || MAIL_APPS.includes(report.browser.name)) report.notes.push(APP_NOTE)

  // microsoft: the Trident number is the real one, and 8 came with the last version, 11
  const trident = /\bTrident\/(\d+)/.exec(trimmed)
  const shown = Number.parseInt(report.browser.version, 10)
  if (report.browser.name === "Internet Explorer" && trident) {
    const real = Math.min(Number(trident[1]) + 4, 11)
    if (shown < real) {
      report.browser.version = `${real}.0`
      report.notes.push(
        `Compatibility View: Internet Explorer ${real} presents itself here as version ${shown}.`
      )
    }
  }

  // "Pinterest for Android/11.2 (a52q; 13)": the app's version first, then the system's
  const system = trimmed.replace(
    /\bfor (Android|iOS)(?: \w+)?\/[\d.]* ?(?:\([^;()]*; ?(?=\d))?/i,
    "$1 "
  )

  // bowser reports EdgeHTML for EdgiOS; every iOS browser is WebKit by policy
  if (report.os.name === "iOS" || report.os.name === "iPadOS") {
    report.engine = {
      name: "WebKit",
      version: report.engine.name === "WebKit" ? report.engine.version : "",
    }
    if (report.device.model === "iPad") report.os.name = "iPadOS"
    // apps write "iOS 16.5" where a browser writes "OS 16_5 like Mac OS X"
    const inApp = /(?:^|[^\w-])i(?:Phone |Pad)?OS[ /](\d+(?:[._]\d+)*)/i.exec(system)?.[1]
    if (!report.os.version && inApp) report.os.version = inApp.replace(/_/g, ".")
  }

  // "TwitterAndroid/9.95" is an app's version, and "Android (33/13;" is the api level, then android 13
  if (report.os.name === "Android") {
    const numbers = system.matchAll(/(?:^|[^\w.-])Android(?:[\s/-]| \(\d+\/)(\d+(?:\.\d+)*)/gi)
    // a number over 20 is an api level: 33 there means android 13
    report.os.version =
      [...numbers].map((match) => match[1]).find((found) => Number.parseInt(found, 10) <= 20) ?? ""
  }

  // os version normalisation + the windows 10/11 problem
  if (report.os.name === "Windows") {
    const named = parsed?.os.versionName
    report.os.version = named || report.os.version.replace(/^NT\s*/i, "")
    if (/Windows NT 10\.0/i.test(trimmed)) {
      // stating the range beats asserting "10" when the string cannot say
      report.os.version = "10 or 11"
      report.osVersionAmbiguous = true
      report.precisionNote =
        "Windows NT 10.0 is sent by both Windows 10 and Windows 11, so the string alone cannot tell them apart."
    }
  } else if (report.os.name === "macOS" && /10[._]15(?:[._]7|; rv:)/.test(trimmed)) {
    report.os.version = "10.15 or later"
    report.osVersionAmbiguous = true
    report.precisionNote =
      "Browsers stopped counting at macOS 10.15, so every later version sends the same number."
    if (report.browser.name === "Safari" && !bot)
      report.notes.push("An iPad sends the same string, unless its owner asks for mobile sites.")
  } else if (/\(Linux; Android 10; K\)/.test(trimmed)) {
    report.os.version = ""
    report.osVersionAmbiguous = true
    report.precisionNote =
      "Chrome sends Android 10 and the model K from every phone and tablet, so neither is real."
  } else if (report.os.name === "Android" && !report.os.version) {
    report.precisionNote = "This Android UA omits the OS version."
  } else if (report.os.name === "iOS" && /iPhone OS 18_[67]\b.*Version\/2[6-9]/.test(trimmed)) {
    report.os.version = "26 or later"
    report.osVersionAmbiguous = true
    report.precisionNote =
      "From version 26 on, Safari sends iOS 18 here. The number after Version is the one to trust."
  }

  // device model - bowser only names Apple hardware
  if (!report.device.model) {
    const named = trimmed.replace(/\s+(?:Build|MIUI)\/[^\s;)]*/g, "")
    for (const { re, vendor } of DEVICE_MODELS) {
      const match = named.match(re)
      if (match) {
        report.device.vendor = report.device.vendor || vendor
        report.device.model = match[1].trim()
        break
      }
    }
  }

  // meta sends "Quest 3" from the 3S too
  const quest = /; (Quest(?: \w+)?)\).* OculusBrowser\//.exec(trimmed)?.[1]
  if (quest) {
    report.device.vendor = "Meta"
    report.device.model = quest === "Quest 3" ? "Quest 3 or 3S" : quest
  }

  // webview / in-app / automation notes
  // before android 4.4 the system browser wrote Version/4.0 too, and some browsers are built on webview
  const webview = /;\s*wv\)/i.test(trimmed) || /Android.*Version\/4\.0 .*Chrome\//.test(trimmed)
  if (webview && report.browser.name === "Chrome" && !bot) {
    report.notes.push("Android WebView: a page shown inside an app, not in the browser itself.")
  }
  if (/\bHeadlessChrome\b/i.test(trimmed)) {
    report.notes.push("Headless Chrome: a browser with no window, driven by a script.")
  }
  if (/\bElectron\//i.test(trimmed)) {
    report.notes.push("Electron: a desktop app built on Chrome.")
  }
  if (known && !app && !bot)
    report.notes.push(`${known.name} in-app browser: a page opened inside the app.`)
  if (/Chrome\/\d+\.0\.0\.0/.test(trimmed)) {
    report.notes.push(
      "Reduced UA: the browser sends zeros after the main version. The full version is only in client hints."
    )
  }

  // bowser's bot rules include bare vendor names like /yahoo/i, which flags a real iPhone
  const bowserBot = report.device.type === "bot"
  if (bowserBot && !bot && looksLikeBrowser(trimmed)) {
    report.device.type = /\bMobi/i.test(trimmed) ? "mobile" : "desktop"
  }

  // bots last: it overrides the device classification, never the other way round
  if (bot || report.device.type === "bot") {
    report.isBot = true
    report.device.type = "bot"
    const words = OPENING_WORDS.exec(plain)
    const identity = botIdentity(plain) ?? (words && { name: words[0], version: "" })
    if (report.browser.name === "Unknown" || parsed?.platform.type === "bot") {
      report.browser = identity ?? programIdentity(plain) ?? report.browser
    } else if (
      identity?.name.replace(/^Headless/, "") !== report.browser.name &&
      (identity || !plain.startsWith(report.browser.name))
    ) {
      // a crawler wearing a browser UA: name the crawler, keep the disguise as a note
      report.notes.push(`Renders as ${report.browser.name} ${report.browser.version}`.trimEnd())
      report.browser = identity ?? { name: "Unknown", version: "" }
    }
  } else if (report.browser.name === "Unknown") {
    report.browser = programIdentity(plain) ?? botIdentity(plain) ?? report.browser
  }

  // "zgrab/0.x"
  report.browser.version = report.browser.version.replace(/[.,;\s]+$/, "")

  report.isMobile = report.device.type === "mobile"
  report.isTablet = report.device.type === "tablet"
  report.isDesktop = report.device.type === "desktop"

  return hints ? applyClientHints(report, hints) : report
}

// the only way to resolve Windows 10 vs 11 or macOS >= 11, and Chromium plus secure context only
export function applyClientHints(report: UaReport, hints: UaClientHints): UaReport {
  const next: UaReport = {
    ...report,
    browser: { ...report.browser },
    os: { ...report.os },
    engine: { ...report.engine },
    device: { ...report.device },
    notes: [...report.notes],
    usedClientHints: true,
  }

  const platform = hints.platform ?? ""
  const platformVersion = hints.platformVersion ?? ""

  if (platformVersion) {
    if (/windows/i.test(platform) || next.os.name === "Windows") {
      const resolved = windowsFromPlatformVersion(platformVersion)
      if (resolved) {
        next.os = { name: "Windows", version: resolved }
        next.osVersionAmbiguous = false
        next.precisionNote = `The system version comes from client hints (${platformVersion}), not from the user agent.`
      }
    } else if (/macos/i.test(platform) || next.os.name === "macOS") {
      next.os = { name: "macOS", version: platformVersion.replace(/(\.0)+$/, "") }
      next.osVersionAmbiguous = false
      next.precisionNote = `The system version comes from client hints (${platformVersion}), not from the user agent.`
    } else if (platform) {
      next.os = { name: platform, version: platformVersion.replace(/(\.0)+$/, "") }
      next.osVersionAmbiguous = false
      next.precisionNote = `The system version comes from client hints (${platformVersion}), not from the user agent.`
    }
  }

  if (hints.model) {
    next.device.model = hints.model
  }
  const brands = hints.fullVersionList ?? hints.brands

  // fullVersionList carries the real build; the UA only has xxx.0.0.0
  const real = (brands ?? []).filter((b) => !/not.a.brand/i.test(b.brand))
  // UA-CH sends marketing names ("Google Chrome"), so an exact match on bowser's name never
  // hit and the Chromium fallback relabelled every Chrome user
  const brand = real.find((b) => sameBrand(b.brand, next.browser.name))
  const chosen = brand ?? real.find((b) => !/^chromium$/i.test(b.brand)) ?? real[0]
  // brave and others write chrome's user agent and give their own name only here
  const renamed = !brand && next.browser.name === "Chrome"
  const major = (version = "") => version.split(".")[0]
  // electron and others with their own numbering would be given the version of the chromium inside
  const sameNumbering =
    next.browser.name === "Unknown" || major(chosen?.version) === major(next.browser.version)
  if (chosen && (brand || renamed || sameNumbering)) {
    next.browser = {
      name: renamed || next.browser.name === "Unknown" ? chosen.brand : next.browser.name,
      version: chosen.version,
    }
    if (hints.fullVersionList) next.notes = next.notes.filter((n) => !n.startsWith("Reduced UA"))
  }

  if (hints.mobile !== undefined && !next.isBot) {
    if (hints.mobile && next.device.type === "desktop") {
      next.device.type = "mobile"
    } else if (!hints.mobile && next.device.type === "mobile") {
      next.device.type = "desktop"
    }
    next.isMobile = next.device.type === "mobile"
    next.isTablet = next.device.type === "tablet"
    next.isDesktop = next.device.type === "desktop"
  }

  return next
}

/** single label for the device badge - the old UI concatenated flags into "MobileTablet" */
export function deviceLabel(report: UaReport): string {
  switch (report.device.type) {
    case "bot":
      return "Automated"
    case "mobile":
      return "Mobile"
    case "tablet":
      return "Tablet"
    case "tv":
      return "TV"
    case "headset":
      return "VR headset"
    case "console":
      return "Games console"
    case "desktop":
      return "Desktop"
    default:
      return "Unknown"
  }
}

export interface HighEntropyReader {
  getHighEntropyValues(hints: string[]): Promise<UaClientHints>
}

/** reads UA-CH from the live browser; null when unsupported (Safari, Firefox) */
export async function readClientHints(): Promise<UaClientHints | null> {
  const data = (
    navigator as Navigator & { userAgentData?: HighEntropyReader & { toJSON?: () => unknown } }
  ).userAgentData
  if (!data || typeof data.getHighEntropyValues !== "function") return null
  try {
    return await data.getHighEntropyValues([
      "platformVersion",
      "fullVersionList",
      "model",
      "architecture",
      "bitness",
    ])
  } catch {
    return null
  }
}
