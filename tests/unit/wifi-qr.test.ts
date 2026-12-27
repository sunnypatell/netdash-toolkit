import { describe, expect, it } from "vitest"
import {
  SECURITY_TOKENS,
  buildWifiUri,
  encodeWifiValue,
  escapeWifiValue,
  isReady,
  looksLikeHex,
  qrFileStem,
  qrPath,
  qrSvg,
  utf8Length,
  validateWifiConfig,
  type WifiConfig,
} from "@/lib/wifi-qr"

// a mis-escaped passphrase produces a QR code that scans fine and joins nothing

const config = (overrides: Partial<WifiConfig> = {}): WifiConfig => ({
  ssid: "Lab-Net",
  password: "correct horse battery",
  security: "wpa2",
  hidden: false,
  ...overrides,
})

describe("escaping the reserved characters", () => {
  it("escapes backslash, semicolon, comma, colon and quote", () => {
    expect(escapeWifiValue("\\")).toBe("\\\\")
    expect(escapeWifiValue(";")).toBe("\\;")
    expect(escapeWifiValue(",")).toBe("\\,")
    expect(escapeWifiValue(":")).toBe("\\:")
    expect(escapeWifiValue('"')).toBe('\\"')
  })

  it("escapes the backslash first, so nothing is double-escaped", () => {
    // escaping ; before \ would escape the backslash it introduces and leave a stray one
    expect(escapeWifiValue("a;b")).toBe("a\\;b")
    expect(escapeWifiValue("a\\;b")).toBe("a\\\\\\;b")
    expect(escapeWifiValue("a\\b")).toBe("a\\\\b")
  })

  it("leaves ordinary characters alone", () => {
    expect(escapeWifiValue("Guest WiFi 2024!")).toBe("Guest WiFi 2024!")
    expect(escapeWifiValue("")).toBe("")
  })

  it("survives a passphrase made entirely of reserved characters", () => {
    expect(escapeWifiValue(';,:"\\')).toBe('\\;\\,\\:\\"\\\\')
  })
})

describe("hex-ambiguous values are quoted", () => {
  it("spots values a scanner would read as hex bytes", () => {
    expect(looksLikeHex("ABCD")).toBe(true)
    expect(looksLikeHex("0123456789abcdef")).toBe(true)
    expect(looksLikeHex("ABC")).toBe(false) // odd length cannot be byte pairs
    expect(looksLikeHex("ABCDG")).toBe(false)
    expect(looksLikeHex("")).toBe(false)
    expect(looksLikeHex("cafe cafe")).toBe(false)
  })

  it("wraps them in double quotes and leaves everything else bare", () => {
    expect(encodeWifiValue("ABCD")).toBe('"ABCD"')
    expect(encodeWifiValue("Lab-Net")).toBe("Lab-Net")
    // escaping still happens inside the quotes
    expect(encodeWifiValue("Guest;Net")).toBe("Guest\\;Net")
  })
})

describe("the URI a scanner receives", () => {
  it("has the documented shape, terminated by an empty field", () => {
    expect(buildWifiUri(config({ ssid: "Lab-Net", password: "hunter2000" }))).toBe(
      "WIFI:T:WPA;S:Lab-Net;P:hunter2000;;"
    )
  })

  it("maps each security type to its token", () => {
    expect(SECURITY_TOKENS).toEqual({ wpa2: "WPA", wpa3: "WPA", wep: "WEP", open: "nopass" })
    // wi-fi alliance wpa3 specification, section 8.1: the type stays WPA and R:1 marks wpa3-only
    expect(buildWifiUri(config({ security: "wpa3", password: "hunter2000" }))).toBe(
      "WIFI:T:WPA;R:1;S:Lab-Net;P:hunter2000;;"
    )
    expect(buildWifiUri(config())).not.toContain("R:")
    expect(buildWifiUri(config({ security: "wep" }))).toContain("T:WEP;")
  })

  it("omits the passphrase field entirely for an open network", () => {
    const uri = buildWifiUri(config({ security: "open", password: "ignored" }))
    expect(uri).toBe("WIFI:T:nopass;S:Lab-Net;;")
    expect(uri).not.toContain("ignored")
  })

  it("adds H:true only for a hidden network", () => {
    expect(buildWifiUri(config({ hidden: true }))).toContain("H:true;")
    expect(buildWifiUri(config({ hidden: false }))).not.toContain("H:")
  })

  it("escapes a passphrase containing every reserved character", () => {
    const uri = buildWifiUri(config({ ssid: "A;B", password: 'p:a,s"s\\word' }))
    expect(uri).toBe('WIFI:T:WPA;S:A\\;B;P:p\\:a\\,s\\"s\\\\word;;')
    // an unescaped ; would terminate the field early and truncate the credential
    expect(uri.split(";").length).toBeGreaterThan(0)
    expect(uri).not.toMatch(/[^\\];a/)
  })

  it("quotes a hex-looking ssid and passphrase", () => {
    expect(buildWifiUri(config({ ssid: "ABCD", password: "DEADBEEF" }))).toBe(
      'WIFI:T:WPA;S:"ABCD";P:"DEADBEEF";;'
    )
  })

  // zxing barcode contents: a quoted P: is an ascii value, a bare all-hex one is read as hex
  it("leaves a 64 hex digit WPA PSK bare, since quoting makes it a 64 character passphrase", () => {
    const psk = "a1".repeat(32)
    expect(validateWifiConfig(config({ password: psk })).errors).toEqual({})
    expect(buildWifiUri(config({ password: psk }))).toBe(`WIFI:T:WPA;S:Lab-Net;P:${psk};;`)
  })

  it("leaves 10 and 26 hex digit WEP keys bare", () => {
    for (const key of ["0123456789", "0123456789abcdef0123456789"]) {
      expect(validateWifiConfig(config({ security: "wep", password: key })).errors, key).toEqual({})
      expect(buildWifiUri(config({ security: "wep", password: key })), key).toBe(
        `WIFI:T:WEP;S:Lab-Net;P:${key};;`
      )
    }
  })

  it("still quotes hex that can only be a passphrase", () => {
    // 62 hex digits is no PSK length, so it stays a literal passphrase
    const almost = "ab".repeat(31)
    expect(buildWifiUri(config({ password: almost }))).toContain(`P:"${almost}";`)
    // sae has no raw-PSK form, so 64 hex digits there are a password string
    const psk = "a1".repeat(32)
    expect(buildWifiUri(config({ security: "wpa3", password: psk }))).toContain(`P:"${psk}";`)
  })
})

describe("validation follows IEEE 802.11", () => {
  it("counts the SSID limit in octets, not characters", () => {
    // ieee std 802.11-2020 9.4.2.2: the SSID element body is 0-32 octets
    expect(utf8Length("café")).toBe(5)
    const wide = "é".repeat(20) // 40 octets, 20 characters
    expect(utf8Length(wide)).toBe(40)
    const result = validateWifiConfig(config({ ssid: wide }))
    expect(result.errors.ssid).toMatch(/40 bytes.*32/)
  })

  it("accepts a 32 octet ascii ssid and rejects 33", () => {
    expect(validateWifiConfig(config({ ssid: "a".repeat(32) })).errors).toEqual({})
    expect(validateWifiConfig(config({ ssid: "a".repeat(33) })).errors.ssid).toMatch(/33/)
  })

  it("requires an ssid", () => {
    expect(validateWifiConfig(config({ ssid: "   " })).errors.ssid).toMatch(
      /Enter the network name/
    )
  })

  it("enforces the 8-63 character WPA passphrase range", () => {
    // ieee std 802.11-2020 annex j.4.1
    expect(validateWifiConfig(config({ password: "short12" })).errors.password).toMatch(
      /This one is 7/
    )
    expect(validateWifiConfig(config({ password: "a".repeat(8) })).errors).toEqual({})
    expect(validateWifiConfig(config({ password: "a".repeat(63) })).errors).toEqual({})
    // "a" is a hex digit, so 64 of them are a valid PSK; 64 non-hex are not
    expect(validateWifiConfig(config({ password: "z".repeat(64) })).errors.password).toMatch(/64/)
  })

  // hostapd.conf: "SAE passwords do not have such constraints"
  it("lets a wpa3 password be shorter or longer, and says who may refuse it", () => {
    for (const password of ["cat", "z".repeat(64), "z".repeat(128)]) {
      const result = validateWifiConfig(config({ security: "wpa3", password }))
      expect(result.errors, password).toEqual({})
      expect(result.warnings.join(" "), password).toMatch(/some routers and phones/)
      expect(buildWifiUri(config({ security: "wpa3", password }))).toContain("T:WPA;R:1;")
    }
    const usual = validateWifiConfig(config({ security: "wpa3", password: "a".repeat(8) }))
    expect(usual).toEqual({ errors: {}, warnings: [] })
    const huge = validateWifiConfig(config({ security: "wpa3", password: "z".repeat(129) }))
    expect(huge.errors.password).toMatch(/128.*129/)
    const empty = validateWifiConfig(config({ security: "wpa3", password: "" }))
    expect(empty.errors.password).toMatch(/Enter the password/)
    expect(empty.warnings).toEqual([])
  })

  it("accepts a 64 hex digit PSK, which is not a passphrase", () => {
    expect(validateWifiConfig(config({ password: "a1".repeat(32) })).errors).toEqual({})
  })

  it("warns about a non-ascii passphrase instead of silently mis-deriving a key", () => {
    const result = validateWifiConfig(config({ password: "pässwörd123" }))
    expect(result.errors).toEqual({})
    expect(result.warnings.join(" ")).toMatch(/outside plain ASCII/)
  })

  it("accepts both WEP key lengths in ascii and hex", () => {
    for (const key of ["abcde", "abcdefghijklm", "0123456789", "0".repeat(26)]) {
      expect(validateWifiConfig(config({ security: "wep", password: key })).errors, key).toEqual({})
    }
    for (const key of ["abcd", "abcdefg", "0".repeat(11)]) {
      expect(
        validateWifiConfig(config({ security: "wep", password: key })).errors.password,
        key
      ).toMatch(/WEP key/)
    }
  })

  it("always says WEP is broken", () => {
    const result = validateWifiConfig(config({ security: "wep", password: "abcde" }))
    expect(result.warnings.join(" ")).toMatch(/broken/)
  })

  it("needs no password for an open network", () => {
    expect(validateWifiConfig(config({ security: "open", password: "" })).errors).toEqual({})
  })

  it("requires a password for a secured network", () => {
    const result = validateWifiConfig(config({ password: "" }))
    expect(result.errors.password).toMatch(/Enter the password/)
    expect(isReady(result)).toBe(false)
  })

  it("reads 64 hex digits as a plain password for wpa3, which has no key form", () => {
    const result = validateWifiConfig(config({ security: "wpa3", password: "a1".repeat(32) }))
    expect(result.errors).toEqual({})
    expect(result.warnings.join(" ")).toMatch(/8 to 63/)
  })
})

describe("drawing the code", () => {
  // two rows by hand: dark, light, dark / dark, dark, light, and a blank third
  const modules = { size: 3, data: [1, 0, 1, 1, 1, 0, 0, 0, 0] }

  it("draws each run once, inside a four module margin", () => {
    expect(qrPath(modules)).toBe("M4 4h1v1h-1zM6 4h1v1h-1zM4 5h2v1h-2z")
  })

  it("writes an svg with its own white background", () => {
    const svg = qrSvg(modules)
    expect(svg).toContain('viewBox="0 0 11 11"')
    expect(svg).toContain('fill="white" d="M0 0h11v11H0z"')
  })
})

describe("download filename", () => {
  it("never carries the passphrase and never carries a path separator", () => {
    expect(qrFileStem("Guest / Lab: Net")).toBe("wifi-qr-Guest-Lab-Net")
    expect(qrFileStem("../../etc")).toBe("wifi-qr-etc")
    expect(qrFileStem("")).toBe("wifi-qr-network")
  })
})

describe("a scanner recovers exactly what was entered", () => {
  // written from the zxing rules rather than from lib/wifi-qr, so the round trip proves the escaping
  function parseWifiUri(uri: string): Record<string, string> {
    const body = uri.slice("WIFI:".length)
    const out: Record<string, string> = {}
    let i = 0
    while (i < body.length) {
      let key = ""
      while (i < body.length && body[i] !== ":") key += body[i++]
      if (i >= body.length) break
      i++
      let value = ""
      while (i < body.length) {
        const ch = body[i]
        if (ch === "\\") {
          value += body[i + 1]
          i += 2
          continue
        }
        if (ch === ";") break
        value += ch
        i++
      }
      i++
      if (key === "") break
      if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1)
      }
      out[key] = value
      if (body[i] === ";") break
    }
    return out
  }

  it("round trips every three-character combination of the reserved set", () => {
    const alphabet = [";", ",", ":", "\\", '"', "a", "1", " ", "#", "%"]
    let checked = 0
    for (const a of alphabet) {
      for (const b of alphabet) {
        for (const c of alphabet) {
          const password = `x${a}${b}${c}y`
          const ssid = `S${c}${a}`
          const parsed = parseWifiUri(
            buildWifiUri({ ssid, password, security: "wpa2", hidden: false })
          )
          expect(parsed.P, JSON.stringify(password)).toBe(password)
          expect(parsed.S, JSON.stringify(ssid)).toBe(ssid)
          checked++
        }
      }
    }
    expect(checked).toBe(1000)
  })

  it("shows what an unescaped semicolon would have cost", () => {
    const password = "first;second"
    const uri = buildWifiUri({ ssid: "N", password, security: "wpa2", hidden: false })
    expect(uri).toContain("P:first\\;second;")
    expect(parseWifiUri(uri).P).toBe(password)
    // the same credential without escaping is silently truncated at the ;
    expect(parseWifiUri(`WIFI:T:WPA;S:N;P:${password};;`).P).toBe("first")
  })

  it("recovers a hex-looking value from its quoted form", () => {
    const parsed = parseWifiUri(
      buildWifiUri({ ssid: "ABCD", password: "DEADBEEF", security: "wpa2", hidden: false })
    )
    expect(parsed.S).toBe("ABCD")
    expect(parsed.P).toBe("DEADBEEF")
  })
})
