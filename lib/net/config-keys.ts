const KEYWORD = String.raw`(?:^|[\s"(])(?:md5|[\w-]*password|passwd|secret|[\w-]*authentication-key|message-digest-key|key-string|snmp-server\s+community|(?:pre-)?shared-key|psk)`
const KEYED = new RegExp(String.raw`${KEYWORD}\s+\S`, "i")
const KEYED_LINE = new RegExp(String.raw`(${KEYWORD}[^\S\r\n]+)\S.*`, "gim")

// a pasted config can hold a key or a password, and those never belong in a link
export const holdsKey = (text: string): boolean => KEYED.test(text)

// the whole rest of the line, because a key number or a hash type often stands before the key
export const withoutKeys = (text: string, instead: string): string =>
  text.replace(KEYED_LINE, (found: string, before: string, at: number) => {
    const lead = text
      .slice(0, at + before.length)
      .split("\n")
      .at(-1)!
    const quoted = lead.split('"').length % 2 === 0
    // a config that lost the quote closing its description would swallow the next lines
    const end = quoted ? /^[^"]+("[^"]*)$/.exec(found.slice(before.length)) : null
    return before + instead + (end?.[1] ?? "")
  })
