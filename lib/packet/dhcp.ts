import { hex, hexBytes, macText, preview, secondsText, sizeText, textOf } from "./format"
import { plainNames } from "./network"
import type { Scope } from "./scope"
import type { Field, Next } from "./types"

const MESSAGES = [
  "",
  "discover",
  "offer",
  "request",
  "decline",
  "ack",
  "nak",
  "release",
  "inform",
  "force renew",
  "lease query",
  "lease unassigned",
  "lease unknown",
  "lease active",
]

type Kind = "ip" | "ips" | "text" | "seconds" | "u8" | "u16" | "flag"

const OPTIONS: Record<number, [name: string, kind?: Kind]> = {
  1: ["Subnet mask", "ip"],
  2: ["Time offset"],
  3: ["Router", "ips"],
  4: ["Time server", "ips"],
  6: ["DNS servers", "ips"],
  7: ["Log server", "ips"],
  12: ["Host name", "text"],
  15: ["Domain name", "text"],
  17: ["Root path", "text"],
  26: ["Interface MTU", "u16"],
  28: ["Broadcast address", "ip"],
  33: ["Static routes", "ips"],
  42: ["NTP servers", "ips"],
  43: ["Vendor information"],
  44: ["NetBIOS name servers", "ips"],
  46: ["NetBIOS node type", "u8"],
  50: ["Requested address", "ip"],
  51: ["Lease time", "seconds"],
  52: ["Overloaded fields", "u8"],
  53: ["Message type"],
  54: ["Server", "ip"],
  55: ["Wanted options"],
  56: ["Message", "text"],
  57: ["Largest message", "u16"],
  58: ["Renew after", "seconds"],
  59: ["Rebind after", "seconds"],
  60: ["Vendor class", "text"],
  61: ["Client ID"],
  66: ["TFTP server name", "text"],
  67: ["Boot file", "text"],
  69: ["SMTP servers", "ips"],
  77: ["User class", "text"],
  81: ["Client full name"],
  82: ["Relay agent information"],
  93: ["Client architecture", "u16"],
  108: ["IPv6-only wait", "seconds"],
  114: ["Captive portal", "text"],
  116: ["Auto configure", "u8"],
  119: ["Domain search"],
  121: ["Classless routes"],
  125: ["Vendor-specific information"],
  150: ["TFTP servers", "ips"],
  249: ["Classless routes (Microsoft)"],
  252: ["Proxy configuration", "text"],
}
const optionName = (code: number) => OPTIONS[code]?.[0] ?? `Option ${code}`

// a client may send only the start of its name, without the zero that ends it (rfc 4702)
const partialName = (b: Uint8Array) => plainNames(Uint8Array.from([...b, 0]))[0] ?? "empty"

const RELAY: Record<number, string> = {
  1: "Circuit ID",
  2: "Remote ID",
  5: "Link selection",
  6: "Subscriber ID",
  11: "Server override",
}

// search: the bytes of option 119 so far, since a long list goes on in a second one (rfc 3397)
function readValue(s: Scope, code: number, item: Field, search: number[]) {
  const kind = OPTIONS[code]?.[1]
  const size = s.left
  if (size === 0) return
  if (kind === "ip" && size === 4) item.value = s.ip("Address", 4)
  else if (kind === "ips" && size % 4 === 0) {
    const all: string[] = []
    while (s.left >= 4) all.push(s.ip("Address", 4))
    item.value = all.join(", ")
  } else if (kind === "seconds" && size === 4) {
    s.u32("Time", (v) => (item.value = secondsText(v)))
  } else if (kind === "u16" && size === 2) s.u16("Value", (v) => (item.value = String(v)))
  else if (kind === "u8" && size === 1) s.u8("Value", (v) => (item.value = String(v)))
  else if (kind === "text") s.raw("Text", size, (b) => (item.value = textOf(b).replace(/\.+$/, "")))
  else if (code === 53) {
    s.u8("Type", (v) => (item.value = `${v} (${MESSAGES[v] ?? "unknown"})`))
  } else if (code === 55) {
    const names: string[] = []
    while (s.left > 0) s.u8("Option", (v) => names[names.push(`${v} (${optionName(v)})`) - 1])
    item.value = names.join(", ")
  } else if (code === 61 && size === 7 && s.peek() === 1) {
    s.u8("Hardware type", () => "1 (Ethernet)")
    item.value = s.mac("MAC")
  } else if (code === 81 && size > 3) {
    const flags = s.u8("Flags", (v) => hex(v, 2))
    s.u16("Response codes", (v) => hex(v))
    s.raw("Name", s.left, (b) => (item.value = flags & 4 ? partialName(b) : textOf(b)))
  } else if (code === 82) {
    const parts: string[] = []
    while (s.left >= 2) {
      const type = s.peek()
      const name = RELAY[type] ?? `Suboption ${type}`
      s.group(name, s.peek(1) + 2, "", (sub, field) => {
        sub.u8("Type")
        sub.u8("Length", sizeText)
        if (sub.left > 0) sub.raw("Value", sub.left, (b) => (field.value = preview(b)))
        parts.push(`${name.toLowerCase()} ${field.value}`)
      })
    }
    item.value = parts.join(", ")
  } else if (code === 119) {
    const before = plainNames(Uint8Array.from(search)).length
    s.raw("Domains", size, (b) => {
      search.push(...b)
      const names = plainNames(Uint8Array.from(search)).slice(before)
      return (item.value = names.join(", ") || "goes on in the next option")
    })
  } else if (code === 121 || code === 249) {
    const routes: string[] = []
    while (s.left > 0) {
      const prefix = s.peek()
      const used = Math.ceil(prefix / 8)
      s.group("Route", 5 + used, "", (route, field) => {
        route.u8("Prefix length", (v) => ({ value: String(v), bad: v > 32 }))
        const network = new Uint8Array(4)
        if (used > 0)
          route.raw("Network", used, (b) => {
            network.set(b.subarray(0, 4))
            return network.join(".")
          })
        field.value = `${network.join(".")}/${prefix} via ${route.ip("Gateway", 4)}`
        routes.push(field.value)
      })
    }
    item.value = routes.join(", ")
  } else {
    s.raw("Value", size, (b) => (item.value = preview(b)))
  }
}

export function dhcp(s: Scope, layer: Field): Next | void {
  const { packet } = s
  packet.say("DHCP", "DHCP message")
  const op = s.u8(
    "Operation",
    (v) => `${v} (${v === 1 ? "request" : v === 2 ? "reply" : "unknown"})`
  )
  s.u8("Hardware type", (v) => `${v}${v === 1 ? " (Ethernet)" : ""}`)
  const macSize = s.u8("Hardware address length")
  s.u8("Relay hops")
  s.u32("Transaction ID", (v) => hex(v, 8))
  s.u16("Seconds since start")
  s.flags("Flags", 2, [[0, "broadcast answers"]])
  s.ip("Client address", 4)
  const offered = s.ip("Your address", 4)
  s.ip("Next server", 4)
  const relay = s.ip("Relay agent", 4)
  let client = ""
  s.raw("Client MAC", 16, (b) => (client = macText(b.subarray(0, Math.min(macSize, 16)))))
  const fixedText = (b: Uint8Array) => {
    const end = b.indexOf(0)
    return textOf(end < 0 ? b : b.subarray(0, end)) || "not set"
  }
  s.raw("Server name", 64, fixedText)
  s.raw("Boot file", 128, fixedText)
  packet.say("BOOTP", `BOOTP ${op === 1 ? "request" : "reply"}`, ` for ${client}`)
  layer.label = "BOOTP"
  layer.value = client
  if (s.left < 4) return
  // plain bootp fills the same place with whatever the vendor liked
  if ((s.peek16() << 16) + s.peek16(2) !== 0x63825363) {
    s.raw("Vendor area", s.left, (b) => preview(b))
    return
  }
  s.u32("Magic cookie", (v) => `${hex(v, 8)} (DHCP)`)

  const seen: Record<number, string> = {}
  const search: number[] = []
  while (s.left > 0) {
    const code = s.peek()
    if (code === 0) {
      const from = s.pos
      while (s.peek() === 0) s.pos += 1
      const size = s.pos - from
      s.pos = from
      s.put("Padding", size, sizeText(size))
      continue
    }
    if (code === 255) {
      s.put("End", 1, "end of options")
      break
    }
    s.need(2, optionName(code))
    s.group(optionName(code), s.peek(1) + 2, "", (option, item) => {
      option.u8("Option")
      option.u8("Length", sizeText)
      readValue(option, code, item, search)
    })
    seen[code] ??= s.fields[s.fields.length - 1].value
  }
  if (s.left > 0) s.raw("Padding", s.left, (b) => sizeText(b.length))

  const type = MESSAGES[Number.parseInt(seen[53] ?? "0", 10)]
  if (!type) return
  const host = seen[12] ? ` (${seen[12]})` : ""
  const wanted = seen[50] ? `, asking for ${seen[50]}` : ""
  const lease = seen[51] ? ` for ${seen[51]}` : ""
  const via = relay === "0.0.0.0" ? "" : `, relayed by ${relay}`
  layer.label = "DHCP"
  layer.value = `${type}, ${client}${host}`
  packet.say("DHCP", `DHCP ${type}`)
  packet.sentence = `DHCP ${type}: ${
    {
      discover: `${client}${host} is looking for a DHCP server${wanted}`,
      offer: `${seen[54] ?? "a server"} offers ${offered} to ${client}${lease}`,
      request: `${client}${host} requests ${seen[50] ?? "its current address"}${seen[54] ? ` from ${seen[54]}` : ""}`,
      ack: `${seen[54] ?? "the server"} gives ${offered === "0.0.0.0" ? "settings" : offered} to ${client}${lease}`,
      nak: `${seen[54] ?? "the server"} refuses ${client}${seen[56] ? ` (${seen[56]})` : ""}`,
      release: `${client}${host} gives its address back`,
      decline: `${client}${host} found ${seen[50] ?? "the address"} already in use`,
    }[type] ?? `${client}${host}`
  }${via}`
}

const V6_MESSAGES: Record<number, string> = {
  1: "solicit",
  2: "advertise",
  3: "request",
  4: "confirm",
  5: "renew",
  6: "rebind",
  7: "reply",
  8: "release",
  9: "decline",
  10: "reconfigure",
  11: "information request",
  12: "relay forward",
  13: "relay reply",
}
const V6_OPTIONS: Record<number, string> = {
  1: "Client ID",
  2: "Server ID",
  3: "Addresses (IA_NA)",
  4: "Temporary addresses (IA_TA)",
  5: "Address",
  6: "Wanted options",
  7: "Preference",
  8: "Elapsed time",
  9: "Relayed message",
  13: "Status",
  14: "Rapid commit",
  16: "Vendor class",
  17: "Vendor information",
  18: "Interface ID",
  23: "DNS servers",
  24: "Domain search",
  25: "Prefixes (IA_PD)",
  26: "Prefix",
  31: "SNTP servers",
  39: "Client full name",
}

function v6Options(s: Scope, found: string[], depth = 0) {
  while (s.left >= 4) {
    const code = s.peek16()
    s.group(V6_OPTIONS[code] ?? `Option ${code}`, s.peek16(2) + 4, "", (option, item) => {
      option.u16("Option")
      option.u16("Length", sizeText)
      if (code === 5 && option.left >= 24) {
        item.value = option.ip("Address", 16)
        option.u32("Preferred for", secondsText)
        option.u32("Valid for", secondsText)
        found.push(item.value)
      } else if (code === 26 && option.left >= 25) {
        option.u32("Preferred for", secondsText)
        option.u32("Valid for", secondsText)
        const prefix = option.u8("Prefix length")
        item.value = `${option.ip("Prefix", 16)}/${prefix}`
        found.push(item.value)
      } else if ((code === 3 || code === 25) && option.left >= 12) {
        option.u32("Identity", (v) => hex(v, 8))
        option.u32("Renew after", secondsText)
        option.u32("Rebind after", secondsText)
      } else if (code === 4 && option.left >= 4) {
        option.u32("Identity", (v) => hex(v, 8))
      } else if (code === 23 || code === 31) {
        const servers: string[] = []
        while (option.left >= 16) servers.push(option.ip("Server", 16))
        item.value = servers.join(", ")
      } else if (code === 6) {
        const wanted: string[] = []
        while (option.left >= 2) {
          option.u16("Option", (v) => wanted[wanted.push(V6_OPTIONS[v] ?? String(v)) - 1])
        }
        item.value = wanted.join(", ")
      } else if (code === 24) {
        option.raw("Domains", option.left, (b) => (item.value = plainNames(b).join(", ")))
      } else if (code === 8 && option.left === 2) {
        option.u16("Elapsed", (v) => (item.value = `${v / 100} s`))
      } else if (code === 13 && option.left >= 2) {
        const status = option.u16("Code")
        item.value = status === 0 ? "success" : `code ${status}`
        if (option.left > 0) item.value += `, ${textOf(option.raw("Message", option.left, textOf))}`
      } else if (code === 39 && option.left > 1) {
        option.u8("Flags", (v) => hex(v, 2))
        option.raw("Name", option.left, (b) => (item.value = partialName(b)))
      } else if (option.left > 0) {
        const id = code === 1 || code === 2
        option.raw("Value", option.left, (b) => (item.value = id ? hexBytes(b) : preview(b)))
      }
      if ([3, 4, 5, 25, 26].includes(code) && option.left >= 4 && depth < 4) {
        const before = found.length
        v6Options(option, found, depth + 1)
        if (!item.value) item.value = found.slice(before).join(", ")
      }
    })
  }
}

export function dhcpv6(s: Scope, layer: Field): Next | void {
  const type = s.u8("Message type", (v) => `${v} (${V6_MESSAGES[v] ?? "unknown"})`)
  const name = V6_MESSAGES[type] ?? `message ${type}`
  layer.value = name
  s.packet.say("DHCPv6", `DHCPv6 ${name}`)
  if (type === 12 || type === 13) {
    s.u8("Relay hops")
    s.ip("Link address", 16)
    s.ip("Peer address", 16)
  } else {
    s.uint("Transaction ID", 3, (v) => hex(v, 6))
  }
  const found: string[] = []
  v6Options(s, found)
  if (found.length > 0) {
    layer.value = `${name}, ${found.join(", ")}`
    s.packet.detail = `, ${found.join(", ")}`
  }
}
