// names that turn up in every log and report without being an indicator

const words = (text: string) => new Set(text.trim().split(/\s+/))

// the thing people mean is the file; these endings are also top-level domains
const FILE_ENDINGS = words("sh py md zip mov so ps cab pm mk gz")
const RUST_FILES = words("main lib mod build test tests utils config error types")

const CODE_OBJECTS = words(`
  self this that process event user system object obj window document item items node file files req
  request res resp response console config data model params args ctx context module exports math
  json string array date time os sys path socket thread logger log parent child target source value
  key entry row field element el doc table index result session client server input output env
`)
const CODE_ENDINGS = words(`
  name id is to map in do call info run open post link date group host page now select search watch
  as at my so st it no se data top work works zone network computer center total
`)

const hostSet = (text: string) => ({
  names: words(text),
  has(host: string): boolean {
    for (let at = 0; at >= 0; at = host.indexOf(".", at + 1)) {
      if (this.names.has(at === 0 ? host : host.slice(at + 1))) return true
    }
    return false
  },
})

const DOCUMENTATION = hostSet("example.com example.net example.org")

// xml namespaces and certificate plumbing
const FORMAT_HOSTS = hostSet(`
  w3.org schema.org xmlsoap.org openxmlformats.org purl.org ogp.me gmpg.org sitemaps.org
  schemas.microsoft.com schemas.android.com ns.adobe.com crl.microsoft.com ocsp.digicert.com
  crl3.digicert.com crl4.digicert.com cacerts.digicert.com ocsp.sectigo.com crl.sectigo.com
  ocsp.verisign.com crl.verisign.com ocsp.globalsign.com crl.globalsign.com ocsp.pki.goog
  crl.pki.goog ocsp.usertrust.com crl.usertrust.com xmlns.com json-schema.org
`)

// a link here is a citation: nobody else can publish on these
const REFERENCE_HOSTS = hostSet(`
  microsoft.com apple.com mozilla.org mitre.org nist.gov cisa.gov cert.org first.org virustotal.com
  wikipedia.org ietf.org rfc-editor.org iana.org icann.org kernel.org python.org gnu.org apache.org
  abuse.ch shodan.io censys.io any.run hybrid-analysis.com urlscan.io cloudflare.com
`)

// anyone can host a file or a mailbox here, so the name says nothing but a link may matter
const SHARED_HOSTS = words(`
  google.com gmail.com googlemail.com drive.google.com docs.google.com sites.google.com
  storage.googleapis.com outlook.com hotmail.com live.com msn.com yahoo.com yahoo.co.uk aol.com
  icloud.com me.com proton.me protonmail.com gmx.com gmx.de mail.ru yandex.ru zoho.com github.com
  raw.githubusercontent.com gist.github.com gitlab.com bitbucket.org dropbox.com onedrive.live.com
  1drv.ms discord.com cdn.discordapp.com telegram.org t.me x.com twitter.com linkedin.com
  facebook.com instagram.com youtube.com reddit.com medium.com pastebin.com amazonaws.com
  s3.amazonaws.com archive.org web.archive.org bit.ly tinyurl.com
`)

const WRAPPERS = hostSet(`
  safelinks.protection.outlook.com urldefense.com urldefense.proofpoint.com
  protect-us.mimecast.com linkprotect.cudasvc.com
`)

export const RESOLVERS = words(`
  8.8.8.8 8.8.4.4 1.1.1.1 1.0.0.1 9.9.9.9 149.112.112.112 208.67.222.222 208.67.220.220
  2001:4860:4860::8888 2001:4860:4860::8844 2606:4700:4700::1111 2606:4700:4700::1001 2620:fe::fe
`)

export const EMPTY_HASHES = words(`
  d41d8cd98f00b204e9800998ecf8427e
  da39a3ee5e6b4b0d3255bfef95601890afd80709
  e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
  cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e
`)

// the special-use endings reports write; ".alt" in a text is a property of an image
export const EXAMPLE_NAME = /\.(?:example|invalid|test)$/

export function hostNoise(host: string): string | null {
  if (DOCUMENTATION.has(host)) return "documentation name"
  if (EXAMPLE_NAME.test(host)) return "reserved for examples and tests"
  if (FORMAT_HOSTS.has(host)) return "used by file formats and certificates"
  if (host.endsWith(".in-addr.arpa") || host.endsWith(".ip6.arpa")) return "reverse DNS name"
  if (WRAPPERS.has(host)) return "link protection wrapper"
  if (REFERENCE_HOSTS.has(host)) return "well-known site"
  if (SHARED_HOSTS.has(host.replace(/^www\./, ""))) return "well-known service"
  return null
}

// a url on a service anyone can publish on stays in the list
export function urlNoise(host: string): string | null {
  if (host === "localhost") return "points at the device itself"
  return SHARED_HOSTS.has(host.replace(/^www\./, "")) ? null : hostNoise(host)
}

// how the name was written, before any case folding: only for names standing alone in the text
export function nameNoise(written: string): string | null {
  const labels = written.split(".")
  const lower = written.toLowerCase().split(".")
  const last = lower[lower.length - 1]
  if (FILE_ENDINGS.has(last)) return "looks like a file name"
  if (last === "rs" && RUST_FILES.has(lower[lower.length - 2])) return "looks like a file name"
  if (labels.length === 2) {
    if (CODE_OBJECTS.has(lower[0]) && CODE_ENDINGS.has(last)) return "looks like code"
    if (/^[A-Z][a-z]+$/.test(labels[1]) && /[a-z]$/.test(labels[0]) && !/^com$/i.test(last)) {
      return /^[A-Z]/.test(labels[0]) ? "looks like code" : "looks like the end of a sentence"
    }
  }
  if (
    labels.every((label) => /^[A-Z][A-Za-z0-9]+$/.test(label)) &&
    !/^(?:com|org)$/.test(last) &&
    written !== written.toUpperCase()
  ) {
    return "looks like code"
  }
  if (/^(?:com|org)$/.test(lower[0]) && lower.length > 2 && !/^(?:com|org|net|io)$/.test(last)) {
    return "looks like a package name"
  }
  return null
}

const VERSION_BEFORE =
  /(?:(?:version|\bver)s?[\s:=.'"()-]*|\brev(?:ision)?[\s:=.]*|\bv[\s.:]|\bbuild[\s:=#]*|\brelease[\s:=]*|\bfirmware[\s:=]*|(?:chrome|chromium|crios|edge?|edga?|opr|opera|firefox|fxios|safari|version|headlesschrome|electron|webkit|curl|wget|python|java|okhttp|agent|client)\/)$/i

// "1.2.3.4-beta" and "pkg-1.2.3.4.rpm"
const VERSION_AFTER =
  /^(?:[-_.]?(?:alpha|beta|rc|snapshot|release|final|build)\b|-\d+[-.](?:el|fc|x86|amd)|[-_.\w]{0,8}\.(?:rpm|deb|tar|tgz|zip|exe|msi|jar|whl|dll|pkg|dmg)\b)/i

export function looksLikeVersion(before: string, address: string, after: string): boolean {
  return VERSION_BEFORE.test(before) || VERSION_AFTER.test(after) || /^\d+(?:\.0){3}$/.test(address)
}
