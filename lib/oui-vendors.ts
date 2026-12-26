// a few common prefixes for code that cannot wait for a file; lib/oui/lookup.ts has the whole registry
const COMMON: Record<string, string> = {
  VMware: "000C29 001C14 005056",
  "Microsoft Corporation": "0003FF 00155D 0017FA",
  "Intel Corporation": "001302 001517 001676 0019D1 001B21 001E67 00216A 0024D7 00A0C9",
  "Oracle VirtualBox": "080027",
  "QEMU/KVM": "525400",
  Parallels: "001C42",
  "Xensource (Citrix)": "00163E",
  "Apple Inc":
    "000393 000502 000A27 000A95 000D93 001124 001451 0016CB 0017F2 0019E3 001B63 001EC2 0021E9 002312 0023DF 002500 00254B 0025BC 002608 00264A 0026B0 0026BB F01898",
  "Cisco Systems": "00000C 000142 000143 000196 000197 000216 000217 00023D 00024A 00024B",
  "Dell Inc": "001422 001AA0 00219B 0023AE 0024E8 002564 0026B9 B083FE D067E5 F01FAF",
  "Hewlett Packard Enterprise":
    "001083 00110A 001321 001560 001635 001708 001871 0019BB 001A4B 001B78 001CC4 001E0B 001F29 00215A 002264 00237D 002481 0025B3 002655",
  "Juniper Networks":
    "000585 00121E 0017CB 0019E2 001BC0 001DB5 002159 002283 00239C 0024DC 002688 2C6BF5 3C6104 5C5EAB 841888 84B59C 9CCC83",
  "Arista Networks": "001C73 28993A 444CA8",
  Fortinet: "00090F 906CAC",
  "Palo Alto Networks": "001B17",
  "Ubiquiti Networks": "00156D 0418D6 24A43C 687251 788A20 802AA8 B4FBE4 DC9FDB F09FC2 FCECDA",
  "Raspberry Pi Foundation": "B827EB DCA632 E45F01",
  "Extreme Networks": "000496 00E02B",
  "Tyan Computer": "00E081",
  "3Com Corporation": "0020AF 005004 006008 006097 00A024",
  "Realtek Semiconductor": "00E04C",
  "Cisco-Linksys": "001217",
  "Asustek Computer": "001731 002354 00E018 485B39",
  "D-Link Corporation": "001E58",
  "TP-Link Technologies": "0019E0 5C899A E894F6",
  "Hewlett Packard": "001438",
  Dell: "0015C5 B8AC6F",
  Microsoft: "001DD8 0050F2 7C1E52",
  "Samsung Electronics": "002119 0021D1 002339 0024E9 00265D A82BB9",
  Google: "001A11 3C5AB4 94EB2C F4F5D8",
  "Amazon Technologies": "0C47C9 18742E 34D270 44650D 84D6D0 A002DC FC65DE",
}

export const COMMON_PREFIXES: ReadonlyMap<string, string> = new Map(
  Object.entries(COMMON).flatMap(([vendor, prefixes]) =>
    prefixes.split(" ").map((prefix) => [prefix, vendor] as const)
  )
)

export function lookupLocal(oui: string): string | null {
  return COMMON_PREFIXES.get(oui.toUpperCase()) ?? null
}

// bit 0 of the first octet marks a group address, bit 1 one that software assigned
export function macFlags(oui: string): { locallyAdministered: boolean; multicast: boolean } {
  const first = Number.parseInt(oui.slice(0, 2), 16)
  return { locallyAdministered: (first & 0x02) !== 0, multicast: (first & 0x01) !== 0 }
}
