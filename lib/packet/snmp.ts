import { hexBytes, preview, sizeText, textOf } from "./format"
import { addressPart, type Scope } from "./scope"
import type { Field, Next } from "./types"

const PDUS: Record<number, string> = {
  0xa0: "get request",
  0xa1: "get next request",
  0xa2: "response",
  0xa3: "set request",
  0xa4: "trap (v1)",
  0xa5: "get bulk request",
  0xa6: "inform",
  0xa7: "trap",
  0xa8: "report",
}
const ERRORS = [
  "no error",
  "too big",
  "no such name",
  "bad value",
  "read only",
  "general error",
  "no access",
]

// the handful of names worth more than their numbers
const OIDS: Record<string, string> = {
  "1.3.6.1.2.1.1.1.0": "sysDescr",
  "1.3.6.1.2.1.1.2.0": "sysObjectID",
  "1.3.6.1.2.1.1.3.0": "sysUpTime",
  "1.3.6.1.2.1.1.4.0": "sysContact",
  "1.3.6.1.2.1.1.5.0": "sysName",
  "1.3.6.1.2.1.1.6.0": "sysLocation",
  "1.3.6.1.6.3.1.1.4.1.0": "snmpTrapOID",
}

interface Header {
  tag: number
  // bytes in the tag and length together
  head: number
  size: number
}

function header(s: Scope): Header {
  s.need(2, "BER length")
  const tag = s.peek()
  const first = s.peek(1)
  if (first < 0x80) return { tag, head: 2, size: first }
  const count = first & 0x7f
  s.need(2 + count, "BER length")
  let size = 0
  for (let i = 0; i < count; i++) size = size * 256 + s.peek(2 + i)
  return { tag, head: 2 + count, size }
}

export function oidText(bytes: Uint8Array): string {
  const parts: number[] = []
  let value = 0
  for (const byte of bytes) {
    value = value * 128 + (byte & 0x7f)
    if (byte & 0x80) continue
    if (parts.length === 0) {
      const top = Math.min(2, Math.floor(value / 40))
      parts.push(top, value - top * 40)
    } else {
      parts.push(value)
    }
    value = 0
  }
  return parts.join(".")
}

function valueText(tag: number, b: Uint8Array): string {
  const number = () => {
    const signed = tag === 0x02 && b[0] > 127 ? -1n : 0n
    return b.reduce((sum, byte) => (sum << 8n) | BigInt(byte), signed)
  }
  switch (tag) {
    case 0x02:
    case 0x41:
    case 0x42:
    case 0x46:
      return String(number())
    case 0x43:
      return `${number()} (${Number(number()) / 100} s)`
    case 0x04:
      return b.length === 0 ? "empty" : preview(b, 48)
    case 0x05:
      return "null"
    case 0x06: {
      const oid = oidText(b)
      return OIDS[oid] ? `${oid} (${OIDS[oid]})` : oid
    }
    case 0x40:
      return addressPart(b).value
    case 0x80:
      return "no such object"
    case 0x81:
      return "no such instance"
    case 0x82:
      return "end of view"
    default:
      return hexBytes(b)
  }
}

function item(s: Scope, label: string): { tag: number; bytes: Uint8Array; value: string } {
  const { tag, head, size } = header(s)
  let value = ""
  const all = s.raw(label, head + size, (b) => (value = valueText(tag, b.subarray(head))))
  return { tag, bytes: all.subarray(head), value }
}

function sequence(
  s: Scope,
  label: string,
  body: (inner: Scope, field: Field, tag: number) => void
) {
  const { tag, head, size } = header(s)
  s.group(label, head + size, "", (inner, field) => {
    field.open = true
    inner.put("Header", head, `${sizeText(size)} inside`)
    body(inner, field, tag)
  })
}

export function snmp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  if (s.peek() !== 0x30) return
  packet.say("SNMP", "SNMP message")
  sequence(s, "Message", (message) => {
    const version = Number(item(message, "Version").value)
    const name = { 0: "SNMPv1", 1: "SNMPv2c", 3: "SNMPv3" }[version] ?? `SNMP version ${version}`
    layer.label = name
    packet.say(name, `${name} message`)
    if (version === 3) {
      sequence(message, "Header", (inner, field) => {
        item(inner, "Message ID")
        item(inner, "Largest message")
        const flags = item(inner, "Flags").bytes[0] ?? 0
        const kind =
          flags & 2 ? "authenticated and encrypted" : flags & 1 ? "authenticated" : "no security"
        field.value = kind
        layer.value = kind
        packet.detail = `, ${kind}`
        item(inner, "Security model")
      })
      item(message, "Security parameters")
      if (message.left > 0) item(message, "Contents")
      return
    }
    const community = textOf(item(message, "Community").bytes)
    packet.report("risk", `The community string is readable: ${name} sends it in clear text.`)
    sequence(message, "PDU", (pdu, field, tag) => {
      const kind = PDUS[tag] ?? `PDU ${tag}`
      field.label = `${kind[0].toUpperCase()}${kind.slice(1)}`
      layer.value = `${kind}, community ${community}`
      packet.say(name, `${name} ${kind}`)
      if (tag === 0xa4) {
        for (const label of ["Enterprise", "Agent", "Generic trap", "Specific trap", "Uptime"])
          item(pdu, label)
      } else {
        item(pdu, "Request ID")
        const status = item(pdu, tag === 0xa5 ? "Non-repeaters" : "Error")
        const index = item(pdu, tag === 0xa5 ? "Largest repetitions" : "Error index")
        if (tag === 0xa2 && Number(status.value) > 0) {
          packet.detail = `, ${ERRORS[Number(status.value)] ?? `error ${status.value}`} at variable ${index.value}`
        }
      }
      const values: string[] = []
      sequence(pdu, "Variables", (list, group) => {
        while (list.left >= 2) {
          sequence(list, "Variable", (pair, variable) => {
            variable.open = false
            const oid = item(pair, "Object").value
            const value = item(pair, "Value")
            variable.value = value.tag === 5 ? oid : `${oid} = ${value.value}`
            values.push(variable.value)
          })
        }
        group.value = `${values.length}`
      })
      if (!packet.detail && values[0])
        packet.detail = `, ${values[0]}${values.length > 1 ? ` and ${values.length - 1} more` : ""}`
    })
  })
}
