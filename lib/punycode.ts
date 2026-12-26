// host names between unicode and punycode (rfc 3492)

// the browser's own encoder; null for text no host name can hold
export function asciiHost(host: string): string | null {
  try {
    return new URL(`http://${host}/`).hostname
  } catch {
    return null
  }
}

// browsers offer no way back
function decode(encoded: string): string | null {
  const split = encoded.lastIndexOf("-")
  let at = split > 0 ? split + 1 : 0
  // nothing after the plain letters means no browser would accept it either
  if (at === encoded.length) return null
  const out = split > 0 ? [...encoded.slice(0, split)] : []
  let [code, index, bias] = [128, 0, 72]
  while (at < encoded.length) {
    const before = index
    for (let weight = 1, k = 36; ; k += 36) {
      const char = encoded.charCodeAt(at++)
      const digit =
        char >= 97 && char <= 122 ? char - 97 : char >= 48 && char <= 57 ? char - 22 : -1
      if (digit < 0) return null
      index += digit * weight
      const threshold = Math.min(26, Math.max(1, k - bias))
      if (digit < threshold) break
      weight *= 36 - threshold
    }
    const length = out.length + 1
    let delta = Math.floor((index - before) / (before === 0 ? 700 : 2))
    delta += Math.floor(delta / length)
    let k = 0
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35)
    bias = k + Math.floor((36 * delta) / (delta + 38))
    code += Math.floor(index / length)
    index %= length
    if (code > 0x10ffff) return null
    out.splice(index++, 0, String.fromCodePoint(code))
  }
  return out.join("")
}

// a label that is not punycode, or is broken, comes back as it was
export const decodeLabel = (label: string): string =>
  /^xn--/i.test(label) ? (decode(label.slice(4).toLowerCase()) ?? label) : label

export const unicodeHost = (host: string): string => host.split(".").map(decodeLabel).join(".")
