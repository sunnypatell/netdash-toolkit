// a pasted config can hold a key or a password, and those never belong in a link
const KEYED =
  /(?:^|\s)(?:md5|[\w-]*password|passwd|secret|[\w-]*authentication-key|message-digest-key|key-string|snmp-server\s+community|(?:pre-)?shared-key|psk)\s+\S/i

export const holdsKey = (text: string): boolean => KEYED.test(text)
