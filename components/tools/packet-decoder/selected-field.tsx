import { Entity } from "@/components/net/entity"
import { CopyButton } from "@/components/ui/copy-button"
import { bitPicture } from "@/lib/packet/decode"
import { hex, hexBytes, sizeText } from "@/lib/packet/format"
import type { DecodedPacket, Field } from "@/lib/packet/types"

const SHOWN = 32

export function rangeText({ start, end, bits }: Field): string {
  if (start === end) return `No bytes, at offset ${start}`
  const range =
    end - start === 1
      ? `Byte ${start} (${hex(start, 2)})`
      : `Bytes ${start} to ${end - 1} (${hex(start, 2)} to ${hex(end - 1, 2)})`
  if (!bits) return range
  const last = bits.from + bits.width - 1
  return `${range}, ${bits.width === 1 ? `bit ${bits.from}` : `bits ${bits.from} to ${last}`}`
}

export function SelectedField({ packet, field }: { packet: DecodedPacket; field: Field | null }) {
  if (!field) {
    return (
      <p className="text-muted-foreground text-sm">
        Select a field to see its bytes, or a byte to see its field.
      </p>
    )
  }
  const bytes = packet.bytes.subarray(field.start, field.end)
  const layer = packet.layers[Number(field.id.split(".")[0])]
  const picture = bitPicture(packet.bytes, field)
  return (
    <div className="space-y-1 text-sm">
      <p className="break-words">
        <span className="font-semibold">{field.label}</span>{" "}
        <span className="tabular font-mono">
          {field.entity ? <EntityText value={field.value} entity={field.entity} /> : field.value}
        </span>
        {field.value && (
          <CopyButton
            value={field.value}
            label="value"
            size="icon-sm"
            className="ml-1 align-middle"
          />
        )}
      </p>
      {field.note && <p className="text-muted-foreground text-pretty">{field.note}</p>}
      <p className="text-muted-foreground">
        {rangeText(field)}
        {layer !== field && `, in ${layer.label}`}
      </p>
      {bytes.length > 0 && (
        <p className="font-mono text-xs break-all">
          {picture ?? hexBytes(bytes.subarray(0, SHOWN), " ")}
          {!picture && bytes.length > SHOWN && (
            <span className="text-muted-foreground font-sans">
              {` and ${sizeText(bytes.length - SHOWN)} more`}
            </span>
          )}
          <CopyButton
            value={hexBytes(bytes)}
            label="bytes as hex"
            size="icon-sm"
            className="ml-1 align-middle"
          />
        </p>
      )}
    </div>
  )
}

function EntityText({ value, entity }: { value: string; entity: string }) {
  const at = value.indexOf(entity)
  if (at < 0) return <Entity value={entity}>{value}</Entity>
  return (
    <>
      {value.slice(0, at)}
      <Entity value={entity} />
      {value.slice(at + entity.length)}
    </>
  )
}
