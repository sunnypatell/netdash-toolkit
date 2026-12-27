// the WIFI: URI scheme per ZXing's Barcode Contents reference, which the phone scanners implement.
// two rules decide correctness: escape \ ; , : and " MECARD style, and quote all-hex text but not a raw hex key.

export type WifiSecurity = "wpa2" | "wpa3" | "wep" | "open"

export interface WifiConfig {
  ssid: string
  password: string
  security: WifiSecurity
  hidden: boolean
}

// the wi-fi alliance wpa3 spec keeps T:WPA for every generation and marks wpa3-only with R:1
export const SECURITY_TOKENS: Record<WifiSecurity, string> = {
  wpa2: "WPA",
  wpa3: "WPA",
  wep: "WEP",
  open: "nopass",
}

export const SECURITY_LABELS: Record<WifiSecurity, string> = {
  wpa2: "WPA2, or WPA2 and WPA3 mixed",
  wpa3: "WPA3 only",
  open: "None (open network)",
  wep: "WEP (obsolete)",
}

// backslash first, or the ones added by the later replacements get escaped a second time
export function escapeWifiValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/:/g, "\\:")
    .replace(/"/g, '\\"')
}

// even-length hex only: odd-length cannot be byte pairs, so quoting it would add noise
export function looksLikeHex(value: string): boolean {
  return value.length >= 2 && value.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(value)
}

// escaped, and quoted when it would otherwise be read as hex
export function encodeWifiValue(value: string): string {
  const escaped = escapeWifiValue(value)
  return looksLikeHex(value) ? `"${escaped}"` : escaped
}

const isPrintableAscii = (value: string) => /^[\x20-\x7e]*$/.test(value)
const isHexKey = (value: string, digits: number) =>
  value.length === digits && /^[0-9a-fA-F]+$/.test(value)

// a 64-digit WPA PSK or a 10/26-digit WEP key; sae takes only a password, so it has none
export function isRawHexKey(security: WifiSecurity, password: string): boolean {
  if (security === "wpa2") return isHexKey(password, 64)
  if (security === "wep") return isHexKey(password, 10) || isHexKey(password, 26)
  return false
}

export function buildWifiUri(config: WifiConfig): string {
  const token = SECURITY_TOKENS[config.security]
  const only = config.security === "wpa3" ? "R:1;" : ""
  let uri = `WIFI:T:${token};${only}S:${encodeWifiValue(config.ssid)};`
  if (config.security !== "open" && config.password) {
    // hex digits need no escaping, and quoting would turn the key into a passphrase
    const password = isRawHexKey(config.security, config.password)
      ? config.password
      : encodeWifiValue(config.password)
    uri += `P:${password};`
  }
  if (config.hidden) uri += "H:true;"
  // the scheme is terminated by an empty field, hence the doubled semicolon
  return `${uri};`
}

export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length
}

export interface WifiValidation {
  // per field; any of these means no code is drawn
  errors: { ssid?: string; password?: string }
  // worth saying, but the code still works
  warnings: string[]
}

function passwordError(security: WifiSecurity, password: string): string | undefined {
  if (security === "open") return undefined
  if (password === "") return "Enter the password for this network."
  if (security === "wep") {
    const text = [5, 13].includes(password.length) && isPrintableAscii(password)
    return text || isRawHexKey("wep", password)
      ? undefined
      : "A WEP key is 5 or 13 characters, or 10 or 26 hex digits."
  }
  if (isRawHexKey(security, password)) return undefined
  if (security === "wpa3") {
    return password.length > 128
      ? `Linux and Android take at most 128 characters. This one is ${password.length}.`
      : undefined
  }
  return usualLength(password)
    ? undefined
    : `A password for WPA2 is 8 to 63 characters. This one is ${password.length}.`
}

// wpa2 insists on it; sae has no such rule, as hostapd.conf says
const usualLength = (password: string) => password.length >= 8 && password.length <= 63

// the ssid limit is 32 octets, not characters (802.11-2020 9.4.2.2); passwords follow annex j.4.1
export function validateWifiConfig(config: WifiConfig): WifiValidation {
  const errors: WifiValidation["errors"] = {}
  const warnings: string[] = []

  const ssidBytes = utf8Length(config.ssid)
  if (config.ssid.trim() === "") errors.ssid = "Enter the network name."
  else if (ssidBytes > 32) {
    errors.ssid = `This name is ${ssidBytes} bytes long, and the limit is 32. Accents and emoji take more than one.`
  } else if (config.ssid !== config.ssid.trim()) {
    warnings.push("The network name starts or ends with a space. Check that the real one does too.")
  }

  const password = passwordError(config.security, config.password)
  if (password) errors.password = password

  if (config.security === "wpa3" && !password && !usualLength(config.password)) {
    warnings.push(
      "WPA3 allows a password of this length, but some routers and phones still insist on 8 to 63 characters."
    )
  }
  if (config.security === "wep") {
    warnings.push("WEP can be broken in minutes. Move this network to WPA2 or WPA3.")
  } else if (config.security !== "open" && !isPrintableAscii(config.password)) {
    warnings.push(
      "The password has characters outside plain ASCII. Some devices turn those into a different key."
    )
  }
  return { errors, warnings }
}

export const isReady = ({ errors }: WifiValidation): boolean => !errors.ssid && !errors.password

// filename-safe stem for a downloaded image; it never carries the password
export function qrFileStem(ssid: string): string {
  const cleaned = ssid.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  return `wifi-qr-${cleaned || "network"}`
}

export interface QrModules {
  size: number
  data: ArrayLike<number | boolean>
}

// the standard asks for four blank modules on every side
export const QUIET_ZONE = 4

// every run of dark modules in a row becomes one rectangle
export function qrPath({ size, data }: QrModules): string {
  let path = ""
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (!data[row * size + column]) continue
      const start = column
      while (column < size && data[row * size + column]) column++
      path += `M${start + QUIET_ZONE} ${row + QUIET_ZONE}h${column - start}v1h${start - column}z`
    }
  }
  return path
}

export function qrSvg(modules: QrModules): string {
  const side = modules.size + QUIET_ZONE * 2
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" width="1024" height="1024" shape-rendering="crispEdges">` +
    `<path fill="white" d="M0 0h${side}v${side}H0z"/><path fill="black" d="${qrPath(modules)}"/></svg>`
  )
}
