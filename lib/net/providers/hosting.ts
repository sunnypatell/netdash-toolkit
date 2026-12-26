// networks that sell servers, not home lines: vpn, proxy and remote desktop exits live here
const HOSTING_ASNS = new Set([
  8075, 8100, 9009, 12876, 14061, 14618, 16276, 16509, 20473, 24940, 28753, 30633, 31898, 35916,
  36236, 36352, 39351, 40676, 45102, 46562, 51167, 53667, 60068, 60781, 62240, 63949, 132203,
  136787, 207137, 212238, 396982,
])
const HOSTING_NAME =
  /\b(?:hosting|hoster|datacent(?:er|re)|data cent(?:er|re)|vps|vpn|dedicated servers?|colocation|cloud)\b/i

// "listed" is a network known to sell servers, "named" only sounds like one.
// null is a lack of evidence, never proof of a home line
export function hostingSign(asn: number, name = ""): "listed" | "named" | null {
  if (HOSTING_ASNS.has(asn)) return "listed"
  return HOSTING_NAME.test(name) ? "named" : null
}
