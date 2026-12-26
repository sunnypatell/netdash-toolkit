import type { ReferenceEntry } from "./entry"
import { ipv4Entries, ipv6Entries } from "./tables/addresses"
import { entries as dhcp } from "./tables/dhcp"
import { entries as dnsCodes } from "./tables/dns-codes"
import { entries as dnsTypes } from "./tables/dns-types"
import { entries as ethertypes } from "./tables/ethertypes"
import { entries as headers } from "./tables/headers"
import { entries as http } from "./tables/http"
import { icmpEntries, icmpv6Entries } from "./tables/icmp"
import { entries as masks } from "./tables/masks"
import { entries as ports } from "./tables/ports"
import { entries as protocols } from "./tables/protocols"
import { smallEntries } from "./tables/small"
import { entries as tcpFlags } from "./tables/tcp-flags"

// every curated row. import this lazily: it is most of the weight of the reference tools
export const ENTRIES: readonly ReferenceEntry[] = [
  ...ports,
  ...protocols,
  ...icmpEntries,
  ...icmpv6Entries,
  ...http,
  ...dnsTypes,
  ...dnsCodes,
  ...ipv4Entries,
  ...ipv6Entries,
  ...masks,
  ...dhcp,
  ...tcpFlags,
  ...headers,
  ...ethertypes,
  ...smallEntries,
]
