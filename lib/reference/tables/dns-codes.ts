import { rfc, type ReferenceEntry } from "../entry"

type Row = readonly [code: number, name: string, text: string, check: string | null, rfc: number]

const ROWS: readonly Row[] = [
  [
    0,
    "NoError",
    "The query worked. With an empty answer, the name exists but has no record of that type.",
    null,
    1035,
  ],
  [
    1,
    "FormErr",
    "The server could not read the query.",
    "Very old servers and some firewalls answer this way to modern queries. Try dig +noedns.",
    1035,
  ],
  [
    2,
    "ServFail",
    "The resolver could not get a usable answer.",
    "Either DNSSEC validation failed or the domain's name servers did not reply. If dig +cd works, DNSSEC is broken.",
    1035,
  ],
  [
    3,
    "NXDomain",
    "The name does not exist, and neither does anything below it.",
    "Look for a typo, an expired domain, or a missing search suffix. Resolvers remember this answer for the time set in the zone's SOA record.",
    1035,
  ],
  [4, "NotImp", "The server does not support this kind of query.", null, 1035],
  [
    5,
    "Refused",
    "The server will not answer you.",
    "Usually an authoritative server was asked about a zone it does not host, or a resolver is closed to your network.",
    1035,
  ],
  [6, "YXDomain", "A name exists that a dynamic update said should not.", null, 2136],
  [7, "YXRRSet", "Records exist that a dynamic update said should not.", null, 2136],
  [8, "NXRRSet", "Records are missing that a dynamic update needs.", null, 2136],
  [
    9,
    "NotAuth",
    "The server is not authoritative for the zone, or the request was not signed correctly.",
    "Seen when a zone transfer or update goes to the wrong server or uses the wrong key.",
    8945,
  ],
  [10, "NotZone", "A name in the update lies outside the zone.", null, 2136],
  [11, "DSOTYPENI", "The server does not support that kind of DNS stateful operation.", null, 8490],
  [
    16,
    "BADVERS",
    "The server does not support this EDNS version. In a signed message the same number is BADSIG: the signature is wrong.",
    null,
    6891,
  ],
  [17, "BADKEY", "The server does not know the TSIG key name.", null, 8945],
  [
    18,
    "BADTIME",
    "The signature is outside its time window.",
    "The clocks differ, usually by more than 5 minutes. Check NTP on both servers.",
    8945,
  ],
  [19, "BADMODE", "The key exchange mode is not supported.", null, 2930],
  [20, "BADNAME", "A key with that name already exists.", null, 2930],
  [21, "BADALG", "The signing algorithm is not supported.", null, 2930],
  [22, "BADTRUNC", "The signature was cut shorter than the server allows.", null, 8945],
  [
    23,
    "BADCOOKIE",
    "The DNS cookie is missing or wrong. The client should ask again with the one it was sent.",
    null,
    7873,
  ],
]

const ALIASES: Readonly<Record<number, readonly string[]>> = {
  0: ["nodata"],
  4: ["notimpl", "not implemented"],
  16: ["badsig"],
}

export const entries: readonly ReferenceEntry[] = ROWS.map(([code, name, text, check, number]) => ({
  table: "dns-codes",
  key: String(code),
  name,
  text,
  ...(check && { check }),
  source: rfc(number),
  aliases: ALIASES[code],
  ...(code > 5 && { rare: true }),
}))
