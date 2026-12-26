import type { DesktopOps } from "@/types/desktop"
import { Failure, cancelled, toFailure } from "./failure"
import { dial } from "./socket"
import { validateHost, type WhoisQuery } from "./validation"

const IANA = "whois.iana.org"
const TIMEOUT_MS = 10_000
const MAX_TEXT = 512_000

// each registry has its own idea of an exact match
export function phrase(server: string, { kind, text }: WhoisQuery): string {
  switch (server) {
    case "whois.arin.net":
      return kind === "asn" ? `a + ${text}` : `n + ${text.split("/")[0]}`
    case "whois.verisign-grs.com":
      return kind === "domain" ? `domain ${text}` : text
    case "whois.denic.de":
      return `-T dn,ace ${text}`
    case "whois.jprs.jp":
      return `${text}/e`
    case "whois.dk-hostmaster.dk":
      return `--show-handles ${text}`
    default:
      return text
  }
}

// a server name chosen by a stranger, so only a public-looking name on the whois port is followed
export function referralIn(text: string): string | null {
  const named =
    /^\s*(?:refer|whois|ReferralServer|Registrar WHOIS Server|Whois Server):[ \t]*(\S+)/im.exec(
      text
    )
  if (!named || /^r?whois:\/\/.*\/.+/i.test(named[1])) return null
  const host = named[1].replace(/^whois:\/\//i, "").replace(/(?::43)?\/?$/, "")
  const checked = validateHost(host)
  return checked.valid && /[a-z]/.test(checked.sanitized) && checked.sanitized.includes(".")
    ? checked.sanitized
    : null
}

const decode = (bytes: Buffer) => {
  const text = bytes.toString("utf8")
  return text.includes("\ufffd") ? bytes.toString("latin1") : text
}

async function ask(server: string, line: string, signal: AbortSignal): Promise<string> {
  const because = (error: unknown) => {
    const { code, message } = toFailure(error)
    return new Failure(code, `${server}: ${message}`)
  }
  const { socket } = await dial(server, 43, TIMEOUT_MS, signal).catch((error: unknown) => {
    throw because(error)
  })
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const settle = (finish: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener("abort", stop)
      socket.destroy()
      finish()
    }
    const text = () => decode(Buffer.concat(chunks)).replaceAll("\r\n", "\n").trim()
    const stop = () => settle(() => reject(cancelled()))
    const timer = setTimeout(
      () => settle(() => reject(new Failure("timeout", `${server} did not answer in time.`))),
      TIMEOUT_MS
    )
    signal.addEventListener("abort", stop, { once: true })
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk)
      size += chunk.length
      if (size > MAX_TEXT) settle(() => resolve(text()))
    })
    socket.on("end", () => settle(() => resolve(text())))
    socket.on("error", (error) => settle(() => reject(because(error))))
    socket.write(`${line}\r\n`)
  })
}

export async function whois(
  query: WhoisQuery,
  { signal }: { signal: AbortSignal }
): Promise<DesktopOps["whois"]["result"]> {
  const answers: { server: string; text: string }[] = []
  // iana knows who runs each tld and each block of numbers
  const first = query.kind === "domain" ? query.text.split(".").at(-1)! : query.text.split("/")[0]
  let server: string | null = IANA
  let line = first
  while (server && answers.length < 4) {
    try {
      answers.push({ server, text: await ask(server, line, signal) })
    } catch (error) {
      // a registrar that hangs up does not take away what the registry already said
      if (signal.aborted || answers.length < 2) throw error
      break
    }
    const next = referralIn(answers.at(-1)!.text)
    server = next && !answers.some((answer) => answer.server === next) ? next : null
    if (server) line = phrase(server, query)
  }
  // iana's own entry for the tld is only worth showing when it is all there is
  return { answers: answers.length > 1 ? answers.slice(1) : answers }
}
