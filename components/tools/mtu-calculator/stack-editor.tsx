import type { ReactNode } from "react"
import { ArrowUp, Plus, X } from "lucide-react"
import { Section } from "@/components/net/section"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { LAYER_KINDS, newLayer, type Layer, type Part, type StackResult } from "@/lib/mtu"

export const partsText = (parts: readonly Part[]): string =>
  parts.map(({ bytes, label }) => `${bytes} ${label}`).join(" + ")

interface StackEditorProps {
  stack: readonly Layer[]
  result: StackResult | null
  onChange: (stack: Layer[]) => void
}

export function StackEditor({ stack, result, onChange }: StackEditorProps) {
  const replace = (index: number, layer: Layer) =>
    onChange(stack.map((item, position) => (position === index ? layer : item)))
  const moveOut = (index: number) =>
    onChange(
      stack.map((item, position) =>
        position === index - 1 ? stack[index] : position === index ? stack[index - 1] : item
      )
    )

  return (
    <Section
      title="Layers, from the outside in"
      className="max-w-5xl"
      aside={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <Plus aria-hidden="true" />
              Add layer
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {LAYER_KINDS.map((kind) => (
              <DropdownMenuItem
                key={kind.id}
                onSelect={() => onChange([...stack, newLayer(kind.id)])}
              >
                {kind.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <ol className="divide-y text-sm">
        <Row
          name="Ethernet"
          detail="14 header + 4 checksum, outside the MTU"
          left={result ? `${result.linkMtu}` : null}
        />
        {stack.map((layer, index) => {
          const kind = LAYER_KINDS.find((candidate) => candidate.id === layer.kind)!
          const row = result?.rows[index]
          return (
            <Row
              key={index}
              name={kind.label}
              detail={row && `${partsText(row.parts)}${row.outside ? ", outside the MTU" : ""}`}
              taken={row && (row.cost > 0 ? `−${row.cost}` : "0")}
              left={row ? String(row.leaves) : null}
              actions={
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${kind.label} outwards`}
                    disabled={index === 0}
                    onClick={() => moveOut(index)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${kind.label}`}
                    onClick={() => onChange(stack.filter((_, position) => position !== index))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </>
              }
            >
              {kind.options.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {kind.options.map((option) => (
                    <Select
                      key={option.id}
                      value={layer.picked[option.id]}
                      onValueChange={(choice) =>
                        replace(index, {
                          ...layer,
                          picked: { ...layer.picked, [option.id]: choice },
                        })
                      }
                    >
                      <SelectTrigger
                        aria-label={`${kind.label}: ${option.label}`}
                        className="w-auto"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {option.choices.map((choice) => (
                          <SelectItem key={choice.id} value={choice.id}>
                            {option.id === "outer" || option.id === "labels"
                              ? `${option.label} ${choice.label}`
                              : choice.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ))}
                </div>
              )}
            </Row>
          )
        })}
      </ol>
    </Section>
  )
}

function Row({
  name,
  detail,
  taken,
  left,
  actions,
  children,
}: {
  name: string
  detail?: string
  taken?: string
  left: string | null
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_4rem_7rem_5rem]">
      <div className="min-w-0">
        <p className="font-medium">{name}</p>
        {detail && <p className="text-muted-foreground text-pretty">{detail}</p>}
        {children}
      </div>
      <span className="tabular row-start-2 font-mono sm:row-start-auto sm:text-right">
        {taken && (
          <>
            <span className="sr-only">Takes </span>
            {taken}
          </>
        )}
        {left && <span className="text-muted-foreground sm:hidden"> leaves {left}</span>}
      </span>
      <span className="text-muted-foreground tabular hidden text-right font-mono sm:block">
        {left && `${left} left`}
      </span>
      <div className="col-start-2 row-start-1 flex justify-end sm:col-start-auto sm:row-start-auto">
        {actions}
      </div>
    </li>
  )
}
