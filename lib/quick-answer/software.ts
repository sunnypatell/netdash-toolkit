import { isPlainWord } from "./command"
import { open, type QuickAnswer } from "./shared"

const PRODUCT =
  /^([a-z][\w.+-]*(?: (?!version )[a-z][\w.+-]*){0,3})(?:[\s/]+v?|_|\s+version\s+)(\d+(?:\.\d+)+\w*)(?:[\s+~-].{0,60}|\s+\(.*)?$/i

// protocols have versions as well, but nobody files a cve against wifi 2.4
const PROTOCOL = /^(?:tls|ssl|dtls|https?|wi-?fi|wpa|usb|bluetooth|ghz|rfc|ip|ipv[46]|version)$/i

// commands too, but with a version behind them they are the program itself. "wget 127.1" has an address
const PROGRAM = /^(?:curl|wget|openssl)$/i

// "nginx 1.18.0", "Apache/2.4.49 (Unix)", "OpenSSH_8.9p1 Ubuntu-3": a server banner or a package
export function readSoftware(text: string): QuickAnswer | null {
  const [, name, version] = PRODUCT.exec(text) ?? []
  if (!name) return null
  const words = name.toLowerCase().split(" ")
  if (words.some((word) => PROTOCOL.test(word))) return null
  if (PROGRAM.test(name) ? Number.parseInt(version) > 9 : words.some(isPlainWord)) return null
  return {
    kind: "software",
    title: `${name} ${version}`,
    facts: [],
    actions: [open("cve-lookup", `${name} ${version}`, { label: "See its known vulnerabilities" })],
  }
}
