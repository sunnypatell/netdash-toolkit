import {
  dottedHex,
  formatSeconds,
  optionInfo,
  toHex,
  toWire,
  type Encoded,
  type EncodedOption,
} from "@/lib/dhcp-options"

// the same bytes, written the way each dhcp server wants to be told

export const SERVER_IDS = [
  "raw",
  "cisco",
  "isc",
  "kea",
  "dnsmasq",
  "windows",
  "mikrotik",
  "fortigate",
  "pfsense",
] as const
export type ServerId = (typeof SERVER_IDS)[number]

interface Server {
  label: string
  render: (encoded: Encoded) => string
  note?: (encoded: Encoded) => string | null
}

const INFINITE = 0xffffffff

const colons = (data: Uint8Array) => toHex(data, ":")
const has = (encoded: Encoded, code: number) => encoded.options.some((item) => item.code === code)
const seconds = (item: EncodedOption) => Number(item.values[0])

// text only where a quoted string survives the server's own parser
function plainText(item: EncodedOption): string | null {
  if (item.kind !== "text") return null
  const text = String.fromCharCode(...item.data)
  return /^[\x20-\x7e]+$/.test(text) && !/["\\$]/.test(text) ? text : null
}

// dhcpd refuses hex where it expects text, and a backslash starts an escape there
function iscText(item: EncodedOption): string | null {
  if (item.kind !== "text") return null
  return Array.from(item.data, (byte) => {
    if (byte < 32 || byte > 126) return `\\${byte.toString(8).padStart(3, "0")}`
    const char = String.fromCharCode(byte)
    return char === '"' || char === "\\" ? `\\${char}` : char
  }).join("")
}

function powershellText(item: EncodedOption): string | null {
  const text = String.fromCharCode(...item.data)
  return item.kind === "text" && /^[\x20-\x7e]+$/.test(text) ? text.replace(/[`$"]/g, "`$&") : null
}

const isAddresses = (item: EncodedOption) => item.kind === "ips" || item.kind === "ip"
const isNumber = (item: EncodedOption) => /^[iu](?:8|16|32)$/.test(item.kind)

const everyClient = (server: string) => (encoded: Encoded) =>
  encoded.vendorClass
    ? `${server} sends this to every client in the scope. Give the "${encoded.vendorClass}" devices their own scope if other vendors share it.`
    : null

function raw({ options }: Encoded): string {
  return options
    .map((item) =>
      [
        `option ${item.code} (${optionInfo(item.code).name}), ${item.data.length} ${item.data.length === 1 ? "byte" : "bytes"}`,
        `  hex          ${toHex(item.data)}`,
        `  colons       ${colons(item.data)}`,
        `  with header  ${toHex(toWire([item]))}`,
      ].join("\n")
    )
    .join("\n\n")
}

function cisco({ options }: Encoded): string {
  const lines = options.map((item) => {
    const list = item.values.join(" ")
    if (item.code === 1) return "! the mask comes from the pool's network command"
    if (item.code === 3) return `default-router ${list}`
    if (item.code === 6) return `dns-server ${list}`
    if (item.code === 44) return `netbios-name-server ${list}`
    if (item.code === 15 && plainText(item)) return `domain-name ${plainText(item)}`
    if (item.code === 51) {
      const total = seconds(item)
      if (total === INFINITE) return "lease infinite"
      const minutes = Math.ceil(total / 60)
      return `lease ${Math.floor(minutes / 1440)} ${Math.floor(minutes / 60) % 24} ${minutes % 60}`
    }
    if (item.code === 61) return `client-identifier ${dottedHex(item.data)}`
    if (isAddresses(item)) return `option ${item.code} ip ${list}`
    const text = plainText(item)
    if (text) return `option ${item.code} ascii "${text}"`
    return `option ${item.code} hex ${toHex(item.data)}`
  })
  return ["ip dhcp pool OFFICE", ...lines.map((line) => ` ${line}`)].join("\n")
}

const ISC_NAMES: Record<number, string> = {
  1: "subnet-mask",
  3: "routers",
  6: "domain-name-servers",
  12: "host-name",
  15: "domain-name",
  26: "interface-mtu",
  28: "broadcast-address",
  42: "ntp-servers",
  43: "vendor-encapsulated-options",
  44: "netbios-name-servers",
  46: "netbios-node-type",
  60: "vendor-class-identifier",
  61: "dhcp-client-identifier",
  66: "tftp-server-name",
  67: "bootfile-name",
  119: "domain-search",
}

function isc({ options, vendorClass }: Encoded): string {
  const define: string[] = []
  const set = options.flatMap((item) => {
    if (item.code === 51) {
      return [`default-lease-time ${seconds(item)};`, `max-lease-time ${seconds(item)};`]
    }
    const known = ISC_NAMES[item.code]
    const name = known ?? `option-${item.code}`
    const text = iscText(item)
    if (!known) {
      const type = isAddresses(item) ? "array of ip-address" : text ? "text" : "string"
      define.push(`option ${name} code ${item.code} = ${type};`)
    }
    if (item.kind === "names") {
      return [`option ${name} ${item.values.map((value) => `"${value}"`).join(", ")};`]
    }
    if (isAddresses(item)) return [`option ${name} ${item.values.join(", ")};`]
    if (known && isNumber(item)) return [`option ${name} ${item.values[0]};`]
    return [`option ${name} ${text ? `"${text}"` : colons(item.data)};`]
  })
  const lines = define.length > 0 ? [...define, ""] : []
  if (vendorClass) {
    return [
      ...lines,
      `class "${vendorClass}" {`,
      `  match if substring(option vendor-class-identifier, 0, ${vendorClass.length}) = "${vendorClass}";`,
      ...set.map((line) => `  ${line}`),
      "}",
    ].join("\n")
  }
  return [...lines, ...set].join("\n")
}

const KEA_NAMES: Record<number, string> = {
  3: "routers",
  6: "domain-name-servers",
  12: "host-name",
  15: "domain-name",
  28: "broadcast-address",
  42: "ntp-servers",
  44: "netbios-name-servers",
  60: "vendor-class-identifier",
  66: "tftp-server-name",
  67: "boot-file-name",
  119: "domain-search",
}

function kea({ options, vendorClass }: Encoded): string {
  const optionData = options
    .filter((item) => item.code !== 51 && item.code !== 61)
    .map((item) => {
      const name = KEA_NAMES[item.code]
      const text = plainText(item)
      if (name && (isAddresses(item) || item.kind === "names")) {
        return { name, data: item.values.join(", ") }
      }
      // a comma would be read as a second value
      if (name && text && !text.includes(",")) return { name, data: text }
      return { code: item.code, "csv-format": false, data: toHex(item.data).toUpperCase() }
    })
  // kea's own definition of 43 refuses raw bytes, so it is redefined as binary
  const optionDef = has({ options, notes: [] }, 43)
    ? { "option-def": [{ name: "vendor-encapsulated-options", code: 43, type: "binary" }] }
    : {}
  const body = optionData.length > 0 ? { ...optionDef, "option-data": optionData } : {}
  const lease = options.find((item) => item.code === 51)
  const client = options.find((item) => item.code === 61)
  return JSON.stringify(
    {
      ...(vendorClass
        ? {
            "client-classes": [
              {
                name: vendorClass.replace(/\W+/g, "-"),
                test: `substring(option[60].hex,0,${vendorClass.length}) == '${vendorClass}'`,
                ...body,
              },
            ],
          }
        : body),
      ...(lease ? { "valid-lifetime": seconds(lease) } : {}),
      ...(client
        ? { reservations: [{ "client-id": colons(client.data), "ip-address": "192.168.1.50" }] }
        : {}),
    },
    null,
    2
  )
}

function dnsmasq({ options, vendorClass }: Encoded): string {
  const tag = vendorClass?.toLowerCase().replace(/\W+/g, "-")
  const prefix = tag ? `tag:${tag},` : ""
  const lines = options.map((item) => {
    if (item.code === 51) {
      const lease = seconds(item) === INFINITE ? "infinite" : seconds(item)
      return `dhcp-range=192.168.1.100,192.168.1.200,${lease}`
    }
    if (item.code === 61) return `dhcp-host=id:${colons(item.data)},192.168.1.50`
    const start = `dhcp-option=${prefix}${item.code}`
    if (isAddresses(item)) return `${start},${item.values.join(",")}`
    if (item.kind === "names") {
      return `dhcp-option=${prefix}option:domain-search,${item.values.join(",")}`
    }
    if (item.kind === "routes") return `${start},${item.values.join(",")}`
    // quotes keep text as text. most text options would send colon hex letter for letter
    const text = item.kind === "text" ? new TextDecoder().decode(item.data) : "\0"
    if (!/[\p{Cc}\ufffd]/u.test(text)) return `${start},"${text.replace(/["\\]/g, "\\$&")}"`
    if (item.data.length === 1) return `${start},${item.data[0]}`
    // T1 and T2 are read as a time, where colon hex counts as 0
    if (item.code === 58 || item.code === 59) return `${start},${seconds(item)}`
    return `${start},${colons(item.data)}`
  })
  return [...(tag ? [`dhcp-vendorclass=set:${tag},${vendorClass}`] : []), ...lines].join("\n")
}

// option numbers a windows server already has a definition for
const onWindows = (code: number) => (code <= 76 && code !== 60) || code === 121

function windows({ options }: Encoded): string {
  const lines = options.flatMap((item) => {
    if (item.code === 51) {
      if (seconds(item) === INFINITE) {
        return ["Set-DhcpServerv4Scope -ScopeId $scope -LeaseDuration ([TimeSpan]::MaxValue)"]
      }
      const total = seconds(item)
      const clock = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60]
      const span = `${Math.floor(total / 86400)}.${clock.map((part) => String(part).padStart(2, "0")).join(":")}`
      return [`Set-DhcpServerv4Scope -ScopeId $scope -LeaseDuration ${span}`]
    }
    if (item.code === 61) {
      return [
        `Add-DhcpServerv4Reservation -ScopeId $scope -IPAddress 192.168.1.50 -ClientId "${toHex(item.data[0] === 1 ? item.data.slice(1) : item.data, "-")}"`,
      ]
    }
    const text = powershellText(item)
    const type = isAddresses(item)
      ? "IPv4Address -MultiValued"
      : text
        ? "String"
        : item.kind === "u8"
          ? "Byte"
          : item.kind === "u16"
            ? "Word"
            : item.kind === "u32" || item.kind === "seconds"
              ? "DWord"
              : item.kind === "u16s"
                ? "Word -MultiValued"
                : "BinaryData"
    const value = isAddresses(item)
      ? item.values.map((address) => `"${address}"`).join(",")
      : text
        ? `"${text}"`
        : isNumber(item) || item.kind === "seconds" || item.kind === "u16s"
          ? item.values.join(",")
          : Array.from(item.data, (byte) => `0x${toHex([byte])}`).join(",")
    return [
      ...(onWindows(item.code)
        ? []
        : [
            `Add-DhcpServerv4OptionDefinition -OptionId ${item.code} -Name "${optionInfo(item.code).name}" -Type ${type}`,
          ]),
      `Set-DhcpServerv4OptionValue -ScopeId $scope -OptionId ${item.code} -Value ${value}`,
    ]
  })
  return ['$scope = "192.168.1.0"', ...lines].join("\n")
}

function mikrotik({ options }: Encoded): string {
  const custom = options.filter(
    (item) =>
      ![1, 3, 6, 42, 51, 61].includes(item.code) && !(item.code === 15 && plainText(item) !== null)
  )
  const network = options.flatMap((item) => {
    if (item.code === 1) {
      const ones = toHex(item.data).replace(/./g, (digit) => parseInt(digit, 16).toString(2))
      return [`netmask=${ones.replaceAll("0", "").length}`]
    }
    if (item.code === 3) return [`gateway=${item.values.join(",")}`]
    if (item.code === 6) return [`dns-server=${item.values.join(",")}`]
    if (item.code === 42) return [`ntp-server=${item.values.join(",")}`]
    if (item.code === 15 && plainText(item) !== null) return [`domain="${plainText(item)}"`]
    return []
  })
  if (custom.length > 0) {
    network.push(`dhcp-option=${custom.map((item) => `option-${item.code}`).join(",")}`)
  }
  const lease = options.find((item) => item.code === 51)
  const client = options.find((item) => item.code === 61)
  return [
    ...custom.map(
      (item) =>
        `/ip dhcp-server option add name=option-${item.code} code=${item.code} value=0x${toHex(item.data)}`
    ),
    ...(network.length > 0
      ? [`/ip dhcp-server network set [find address="192.168.1.0/24"] ${network.join(" ")}`]
      : []),
    ...(lease ? [`/ip dhcp-server set [find name="dhcp1"] lease-time=${seconds(lease)}s`] : []),
    ...(client
      ? [
          `/ip dhcp-server lease add address=192.168.1.50 client-id=${client.data.length > 0 ? Array.from(client.data, (byte) => byte.toString(16)).join(":") : ""}`,
        ]
      : []),
  ].join("\n")
}

function fortigate({ options }: Encoded): string {
  const settings: string[] = []
  const custom = options.filter((item) => {
    if (item.code === 3) settings.push(`set default-gateway ${item.values[0]}`)
    else if (item.code === 1) settings.push(`set netmask ${item.values[0]}`)
    else if (item.code === 51) {
      settings.push(`set lease-time ${seconds(item) === INFINITE ? 0 : seconds(item)}`)
    } else if (item.code === 15 && plainText(item)) {
      settings.push(`set domain "${plainText(item)}"`)
    } else if (item.code === 6 && item.values.length <= 4) {
      settings.push(
        "set dns-service specify",
        ...item.values.map((address, i) => `set dns-server${i + 1} ${address}`)
      )
    } else if (item.code === 42 && item.values.length <= 3) {
      settings.push(
        "set ntp-service specify",
        ...item.values.map((address, i) => `set ntp-server${i + 1} ${address}`)
      )
    } else if (item.code !== 61) return true
    return false
  })
  const entries = custom.flatMap((item, index) => {
    const text = plainText(item)
    const value = isAddresses(item)
      ? ["set type ip", `set ip ${item.values.map((address) => `"${address}"`).join(" ")}`]
      : text
        ? ["set type string", `set value "${text}"`]
        : ["set type hex", `set value "${toHex(item.data).toUpperCase()}"`]
    return [
      `edit ${index + 1}`,
      `    set code ${item.code}`,
      ...value.map((line) => `    ${line}`),
      "next",
    ]
  })
  return [
    "config system dhcp server",
    "    edit 1",
    ...settings.map((line) => `        ${line}`),
    ...(entries.length > 0
      ? ["        config options", ...entries.map((line) => `            ${line}`), "        end"]
      : []),
    "    next",
    "end",
  ].join("\n")
}

function pfsense({ options }: Encoded): string {
  const blocks = options.map((item) => {
    if (item.code === 51) {
      return `Default and maximum lease time\n  ${seconds(item)} seconds (${formatSeconds(seconds(item))})`
    }
    if (item.code === 61) {
      return `DHCP Static Mappings\n  Client identifier  ${toHex(item.data, ":")}`
    }
    const text = plainText(item)
    const [type, value] =
      isAddresses(item) && item.values.length === 1
        ? ["IP address or host", item.values[0]]
        : text
          ? ["Text", text]
          : isNumber(item)
            ? [`Unsigned ${item.data.length * 8}-bit integer`, item.values[0]]
            : ["String", colons(item.data)]
    return [
      "Additional BOOTP/DHCP Options",
      `  Number  ${item.code}`,
      `  Type    ${type}`,
      `  Value   ${value}`,
    ].join("\n")
  })
  return ["Services > DHCP Server > your interface", ...blocks].join("\n\n")
}

export const SERVERS: Record<ServerId, Server> = {
  raw: { label: "Raw hex", render: raw },
  cisco: {
    label: "Cisco IOS and IOS XE",
    render: cisco,
    note: (encoded) =>
      encoded.options.some((item) => item.code === 51 && seconds(item) % 60 > 0) &&
      !encoded.options.some((item) => item.code === 51 && seconds(item) === INFINITE)
        ? "IOS counts leases in whole minutes, so the lease is rounded up to the next one."
        : everyClient("IOS")(encoded),
  },
  isc: {
    label: "ISC dhcpd",
    render: isc,
    note: (encoded) =>
      has(encoded, 61) ? "Put the client identifier inside a host block, not in the subnet." : null,
  },
  kea: {
    label: "Kea (JSON)",
    render: kea,
    note: (encoded) =>
      encoded.vendorClass
        ? "Merge this into Dhcp4. Kea defines client classes there, not inside subnet4."
        : has(encoded, 43)
          ? "Put option-def in Dhcp4, since Kea defines options there, not inside subnet4. The rest fits in Dhcp4 or in one entry of subnet4."
          : "Merge this into Dhcp4, or into one entry of subnet4.",
  },
  dnsmasq: { label: "dnsmasq", render: dnsmasq },
  windows: {
    label: "Windows Server",
    render: windows,
    note: everyClient("Windows"),
  },
  mikrotik: { label: "MikroTik RouterOS", render: mikrotik, note: everyClient("RouterOS") },
  fortigate: {
    label: "FortiGate",
    render: fortigate,
    note: (encoded) =>
      has(encoded, 61)
        ? "FortiOS reserves addresses by MAC address, so option 61 has no place here."
        : encoded.options.some((item) => item.code === 3 && item.values.length > 1)
          ? "FortiOS hands out one default gateway, so only the first router is in there."
          : everyClient("FortiGate")(encoded),
  },
  pfsense: {
    label: "pfSense",
    render: pfsense,
    note: () =>
      "These fields belong to the ISC backend. With the Kea backend, paste the Kea version into the custom configuration instead.",
  },
}
