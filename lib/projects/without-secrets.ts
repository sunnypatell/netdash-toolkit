import { holdsSecret, takeApart } from "@/lib/url-encode"

const HIDDEN = "(hidden)"
// the access-control headers only name such headers, or say yes or no
const SECRET_HEADER =
  /^(?!access-control-).*(?:token|secret|session|csrf|xsrf|api-?key|password|credential|\bauth\b)|^cookie$|^(?:proxy-)?authorization$/i
// an address can also stand behind a comma, a bracket or "url="
const NEXT_ADDRESS = /(?<![a-z\d+.-])(?=[a-z][a-z\d+.-]*:\/\/)/i
const NEXT_COOKIE = /,\s*(?=[^\s;,=]+=)/

function hide(text: string): string {
  if (!holdsSecret(text)) return text
  const parts = takeApart(text)
  const end = /[.,;:)]?$/.exec(text)![0]
  return (parts?.host ? `${parts.scheme}://${parts.host}/${HIDDEN}` : HIDDEN) + end
}

// a link that could sign someone in keeps its host and nothing else
export const withoutSecrets = (text: string): string =>
  text.replace(/[^\s"<>]+/g, (run) =>
    holdsSecret(run) ? hide(run) : run.split(NEXT_ADDRESS).map(hide).join("")
  )

// as the http tools do for the address bar: an address that opens something is left out
export const linkable = (url: string | null): string => (url && !holdsSecret(url) ? url : "")

export function safeHeaderValue(name: string, value: string): string {
  // the name and the attributes of a cookie are what a review needs
  if (/^set-cookie$/i.test(name)) {
    return value
      .split(NEXT_COOKIE)
      .map((cookie) => cookie.replace(/^([^=;]*=)?[^;]*/, (_, own = "") => `${own}${HIDDEN}`))
      .join(", ")
  }
  return SECRET_HEADER.test(name) ? HIDDEN : withoutSecrets(value)
}
