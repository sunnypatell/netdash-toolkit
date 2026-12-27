import type { Finding, Severity } from "@/lib/findings"
import { nonPublicReason } from "@/lib/net/target"
import { onesSum, pseudoSum } from "./checksum"
import { endpointText, hex, ipText, macText, plural, sizeText } from "./format"
import { macNote } from "./mac"
import type { Field, FirstLayer } from "./types"

// thrown when a read would pass the end of its layer; the runner turns it into a sentence
export class CutShort extends Error {
  constructor(
    readonly label: string,
    readonly at: number,
    readonly missing: number,
    readonly end: number
  ) {
    super(label)
  }

  get reason() {
    return this.missing > 0
      ? `${this.label} needs ${plural(this.missing, "more byte")}`
      : `${this.label} has an impossible length`
  }
}

export interface Endpoint {
  address: string
  port?: number
  // a mac address, good enough until an ip header turns up
  link?: boolean
}

interface Flow {
  source: Endpoint
  destination: Endpoint
}

export const FRAGMENT = "this is one fragment of a larger packet"

interface PseudoHeader {
  source: Uint8Array
  destination: Uint8Array
  // why the transport checksum cannot be checked, null when it can
  blocked: string | null
}

export type Shown = string | (Partial<Field> & { value: string })

const asPart = (shown: Shown): Partial<Field> & { value: string } =>
  typeof shown === "string" ? { value: shown } : shown

// everything the decoders learn about one packet as they walk down it
export class Packet {
  readonly layers: Field[] = []
  readonly findings: Finding[] = []
  readonly goodChecksums: string[] = []
  readonly names = new Set<string>()
  readonly vlans: number[] = []
  readonly tunnels: string[] = []
  flow: Flow | null = null
  // the packet an icmp error quotes back; it must not replace the real flow
  quote: Flow | null = null
  quoting = false
  pseudo: PseudoHeader | null = null
  tunnelName = "IP in IP"
  protocol = ""
  what = ""
  private about = ""
  private whole: string | null = null
  // an ip length that fits proves the bytes after it are not cut by the capture
  bounded = false
  // bytes the ip length counts past the end of the capture
  missing = 0
  // what carries the rest of the message, when a short read is expected
  continued: "segment" | "fragment" | null = null
  // broken structures so far; past a few, the header is noise and reading on helps nobody
  faults = 0
  // the layer the bytes stop in, when they stop early
  cut: string | null = null

  constructor(
    readonly bytes: Uint8Array,
    readonly firstLayer: FirstLayer,
    // bytes the capture file says it left out
    readonly lost = 0
  ) {}

  get detail() {
    return this.about
  }

  // a quoted packet runs through the same decoders and must not speak for the real one
  set detail(text: string) {
    if (!this.quoting) this.about = text
  }

  get sentence() {
    return this.whole
  }

  // a full verdict, from a protocol that has no "from a to b"
  set sentence(text: string | null) {
    if (!this.quoting) this.whole = text
  }

  say(protocol: string, what: string, detail = "") {
    if (this.quoting) return
    this.protocol = protocol
    this.what = what
    this.detail = detail
    this.sentence = null
  }

  // why a checksum over the rest of the ip packet cannot be checked
  get cutReason() {
    if (this.missing === 0) return null
    return this.continued ? "the rest is in a later fragment" : "the capture is cut short"
  }

  dataText(size: number) {
    return `${sizeText(size)} of data${this.pseudo?.blocked === FRAGMENT ? " in this fragment" : ""}`
  }

  report(severity: Severity, title: string, extra: Partial<Finding> = {}) {
    if (this.quoting) return
    this.findings.push({ id: `f${this.findings.length}`, severity, title, ...extra })
  }

  // a message longer than its segment ends in a later one, unless the capture is what cut it
  goesOn(message: string, have: number, size: number) {
    if (!this.bounded) return
    this.continued = "segment"
    this.report("info", `This ${message} goes on in the next TCP segment.`, {
      evidence: `${have.toLocaleString("en-US")} of ${plural(size, "byte")} are here`,
    })
  }

  setAddresses(source: string, destination: string, link = false) {
    const next: Flow = {
      source: { address: source, link },
      destination: { address: destination, link },
    }
    if (this.quoting) {
      this.quote ??= next
      return
    }
    if (this.flow && !this.flow.source.link) {
      const { source: from, destination: to } = this.flow
      this.tunnels.push(`${this.tunnelName} from ${from.address} to ${to.address}`)
      this.tunnelName = "IP in IP"
    }
    this.flow = next
    if (!link) this.name(source, destination)
  }

  setPorts(source: number, destination: number) {
    const flow = this.quoting ? this.quote : this.flow
    if (!flow) return
    flow.source.port = source
    flow.destination.port = destination
  }

  // remembers what the verdict may link to; anything private or local has no page to link
  name(...values: string[]) {
    for (const value of values) if (hasLookup(value)) this.names.add(value)
  }
}

const LOCAL_NAMES = /\.(local|localhost|internal|lan|home|arpa|test|invalid|example)$/i

export function hasLookup(value: string): boolean {
  if (/^AS\d+$/.test(value)) return true
  if (value.includes(":") || /^[\d.]+$/.test(value)) return nonPublicReason(value) === null
  return /^[a-z0-9_-]+(\.[a-z0-9_-]+)*\.[a-z][a-z0-9-]+$/i.test(value) && !LOCAL_NAMES.test(value)
}

export const flowText = (end: Endpoint) => endpointText(end.address, end.port)

// a window onto one header, or one structure inside it, that records a field for every read
export class Scope {
  pos: number

  constructor(
    readonly packet: Packet,
    readonly fields: Field[],
    readonly start: number,
    readonly end: number
  ) {
    this.pos = start
  }

  get left() {
    return this.end - this.pos
  }

  get rest() {
    return this.packet.bytes.subarray(this.pos, this.end)
  }

  // looks ahead without recording; -1 past the end
  peek(offset = 0): number {
    const at = this.pos + offset
    return at < this.end ? this.packet.bytes[at] : -1
  }

  peek16(offset = 0): number {
    return offset + 2 > this.left ? -1 : (this.peek(offset) << 8) | this.peek(offset + 1)
  }

  need(length: number, label: string) {
    if (length < 0) throw new CutShort(label, this.pos, 0, -1)
    if (length > this.left) {
      throw new CutShort(label, this.pos, length - this.left, this.end)
    }
  }

  skip(length: number) {
    this.need(length, "the next field")
    this.pos += length
  }

  put(label: string, length: number, shown: Shown): Field {
    this.need(length, label)
    const field: Field = {
      id: "",
      label,
      start: this.pos,
      end: this.pos + length,
      ...asPart(shown),
    }
    this.fields.push(field)
    this.pos += length
    return field
  }

  private read(size: number, label: string): number {
    this.need(size, label)
    let value = 0
    for (let i = 0; i < size; i++) value = value * 256 + this.packet.bytes[this.pos + i]
    return value
  }

  uint(label: string, size: number, show: (value: number) => Shown = String): number {
    const value = this.read(size, label)
    this.put(label, size, show(value))
    return value
  }

  u8 = (label: string, show?: (value: number) => Shown) => this.uint(label, 1, show)
  u16 = (label: string, show?: (value: number) => Shown) => this.uint(label, 2, show)
  u32 = (label: string, show?: (value: number) => Shown) => this.uint(label, 4, show)

  u64(label: string, show: (value: bigint) => Shown = String): bigint {
    this.need(8, label)
    let value = 0n
    for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(this.packet.bytes[this.pos + i])
    this.put(label, 8, show(value))
    return value
  }

  raw(label: string, length: number, show: (bytes: Uint8Array) => Shown): Uint8Array {
    this.need(length, label)
    const bytes = this.packet.bytes.subarray(this.pos, this.pos + length)
    this.put(label, length, show(bytes))
    return bytes
  }

  mac(label: string): string {
    return macText(this.raw(label, 6, (b) => ({ value: macText(b), note: macNote(b) })))
  }

  ip(label: string, size: 4 | 16): string {
    const bytes = this.raw(label, size, (b) => addressPart(b))
    return ipText(bytes)
  }

  // a field narrower than a byte; reading it does not move on, `skip` does
  bits(
    label: string,
    from: number,
    width: number,
    show: (value: number) => Shown = String
  ): number {
    const first = from >> 3
    const last = (from + width + 7) >> 3
    this.need(last, label)
    let value = 0
    for (let i = first; i < last; i++) value = value * 256 + this.packet.bytes[this.pos + i]
    value = Math.floor(value / 2 ** (last * 8 - from - width)) % 2 ** width
    this.fields.push({
      id: "",
      label,
      start: this.pos + first,
      end: this.pos + last,
      bits: { from: from - first * 8, width },
      ...asPart(show(value)),
    })
    return value
  }

  // a run of single bits under one heading that names the ones that are set
  flags(
    label: string,
    size: number,
    names: ReadonlyArray<readonly [bit: number, name: string]>,
    show: (set: string[]) => Shown = (set) => set.join(", ") || "none"
  ): Set<string> {
    const set: string[] = []
    this.group(label, size, "", (inner, field) => {
      for (const [bit, name] of names) {
        if (inner.bits(name, bit, 1, (on) => (on ? "set" : "not set"))) set.push(name)
      }
      Object.assign(field, asPart(show(set)))
      inner.skip(size)
    })
    return new Set(set)
  }

  // a structure with a known length: a short read inside it does not lose what follows
  group(
    label: string,
    length: number,
    shown: Shown,
    body: (inner: Scope, field: Field) => void
  ): Field {
    if (length < 0) this.need(length, label)
    const end = Math.min(this.pos + length, this.end)
    const field: Field = {
      id: "",
      label,
      start: this.pos,
      end,
      ...asPart(shown),
      children: [],
    }
    this.fields.push(field)
    const inner = new Scope(this.packet, field.children!, this.pos, end)
    try {
      body(inner, field)
      if (inner.left > 0) inner.put("Rest", inner.left, `${plural(inner.left, "byte")} not decoded`)
    } catch (error) {
      if (!(error instanceof CutShort) || length > this.left) throw error
      if (++this.packet.faults > 5) throw error
      field.bad = true
      field.note = `Too short for its own contents: ${error.reason}.`
      this.packet.report("broken", `${field.label}: the lengths do not add up. ${error.reason}.`)
    }
    if (length > this.left) throw new CutShort(label, this.pos, length - this.left, this.end)
    this.pos += length
    return field
  }

  // a checksum field over [start, end) of the packet, with the ip pseudo header when `protocol` is given
  checksum(
    name: string,
    start: number,
    end: number,
    protocol?: number,
    pseudoOptional = false
  ): number {
    const { bytes, pseudo, quoting } = this.packet
    const at = this.pos
    return this.u16("Checksum", (actual) => {
      const blocked =
        protocol !== undefined && !pseudo
          ? "there is no IP header to check it against"
          : end > bytes.length
            ? "the capture is cut short"
            : (pseudo?.blocked ?? null)
      if (quoting || blocked) {
        return {
          value: `${hex(actual)}, not checked`,
          note: quoting
            ? "The quoted copy is cut short, so this cannot be checked."
            : `Cannot be checked: ${blocked}.`,
        }
      }
      const seed =
        protocol === undefined
          ? 0
          : pseudoSum(pseudo!.source, pseudo!.destination, protocol, end - start)
      const adds = (from: number) => onesSum(bytes, start, end, from) === 0xffff
      if (adds(seed) || (pseudoOptional && adds(0))) {
        this.packet.goodChecksums.push(name)
        return `${hex(actual)}, correct`
      }
      const others = onesSum(bytes, at + 2, end, onesSum(bytes, start, at, seed))
      // only udp keeps zero for "no checksum" and sends all ones instead
      const expected = hex(~others & 0xffff || (protocol === 17 ? 0xffff : 0))
      if (actual === 0 || (protocol !== undefined && actual === seed)) {
        this.packet.report(
          "info",
          `The ${name} checksum was left for the network card to fill in.`,
          {
            evidence: `${hex(actual)} in the packet, ${expected} once finished`,
            why: "The field holds only what the system writes before checksum offload. That is normal for a packet captured on the machine that sent it.",
          }
        )
        return { value: `${hex(actual)}, unfinished`, note: `The card would write ${expected}.` }
      }
      this.packet.report("broken", `The ${name} checksum is wrong.`, {
        evidence: `${hex(actual)} in the packet, ${expected} expected`,
        why: "Captured on the sending machine, this is usually checksum offload: the card fills the field in after the capture. Captured anywhere else, the packet was damaged or edited, and the receiver drops it.",
      })
      return { value: `${hex(actual)}, wrong`, note: `Should be ${expected}.`, bad: true }
    })
  }
}

export function addressPart(bytes: Uint8Array): Partial<Field> & { value: string } {
  const value = ipText(bytes)
  const reason = nonPublicReason(value)
  return {
    value,
    note: reason ? `${reason[0].toUpperCase()}${reason.slice(1)} address` : undefined,
    entity: reason === null ? value : undefined,
  }
}
