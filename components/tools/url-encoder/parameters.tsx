import { Plus, X } from "lucide-react"
import { Section } from "@/components/net/section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Input } from "@/components/ui/input"
import { anchorFocus } from "@/lib/focus"
import { addParam, editParam, removeParams, type UrlParam, type UrlParts } from "@/lib/url-encode"

interface ParametersProps {
  parts: UrlParts
  onChange: (text: string) => void
}

// every edit rewrites the url above, so there is one copy of the truth
export function Parameters({ parts, onChange }: ParametersProps) {
  const { params } = parts
  return (
    <Section
      title={`Parameters (${params.length})`}
      aside={
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(addParam(parts))}>
          <Plus aria-hidden="true" />
          Add parameter
        </Button>
      }
    >
      <ul data-focus-anchor tabIndex={-1} className="divide-y outline-none">
        {params.map((param, index) => (
          <li key={index} className="py-2">
            <Row
              param={param}
              position={index + 1}
              onEdit={(change) => onChange(editParam(parts, index, change))}
              onRemove={() => onChange(removeParams(parts, (_, i) => i === index))}
            />
          </li>
        ))}
      </ul>
      {params.length === 0 && (
        <p className="text-muted-foreground text-sm">Nothing after a question mark.</p>
      )}
    </Section>
  )
}

interface RowProps {
  param: UrlParam
  position: number
  onEdit: (change: { key?: string; value?: string }) => void
  onRemove: () => void
}

function Row({ param, position, onEdit, onRemove }: RowProps) {
  const name = param.key || `parameter ${position}`
  const noteId = `url-parameter-${position}-note`
  const noted = param.error !== null || param.again !== null
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[minmax(0,14rem)_1fr_auto]">
        <Input
          value={param.key}
          onChange={(event) => onEdit({ key: event.target.value })}
          placeholder="Name"
          aria-label={`Name of parameter ${position}`}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="font-mono"
        />
        <Input
          value={param.value}
          onChange={(event) => onEdit({ value: event.target.value })}
          placeholder={param.hasValue ? "Empty" : "No value"}
          aria-label={`Value of ${name}`}
          aria-invalid={param.error ? true : undefined}
          aria-describedby={noted ? noteId : undefined}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="col-start-1 font-mono sm:col-start-auto"
        />
        <span className="col-start-2 row-span-2 row-start-1 flex flex-col items-center sm:col-start-auto sm:row-span-1 sm:row-start-auto sm:flex-row">
          <CopyButton value={param.value} label={`value of ${name}`} />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ${name}`}
            onClick={(event) => {
              anchorFocus(event.currentTarget)
              onRemove()
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </span>
      </div>
      {param.tracker && <Badge variant="warning">Tracking: {param.tracker}</Badge>}
      {param.error && (
        <p id={noteId} role="status" className="text-destructive text-sm">
          {param.error}
        </p>
      )}
      {param.again !== null && (
        <p id={noteId} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 break-all">
            Encoded twice. Decoded again it is <span className="font-mono">{param.again}</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onEdit({ value: param.again! })}
          >
            Encode it once
          </Button>
        </p>
      )}
    </div>
  )
}
