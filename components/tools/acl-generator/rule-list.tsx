"use client"

import { memo, useId, type KeyboardEvent, type ReactNode } from "react"
import { ArrowDown, ArrowUp, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { PROTOCOL_IDS, protocolId, type AclRule, type Rest, type RuleField } from "@/lib/acl/model"
import type { CheckedRule } from "@/lib/acl/resolve"
import { anchorFocus } from "@/lib/focus"
import { cn } from "@/lib/utils"

// enough for nearly every list; past it, drawing every row slows each keystroke
export const SHOWN = 150

// how a tcp rule for replies looks in the protocol menu
const REPLIES = "tcp-established"

const COLUMNS =
  "@4xl:grid-cols-[1.75rem_6rem_8.5rem_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_1.5rem_minmax(0,1fr)_6.75rem]"
const COLUMNS_WITH_SOURCE_PORT =
  "@4xl:grid-cols-[1.75rem_6rem_8.5rem_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_1.5rem_minmax(0,0.8fr)_6.75rem]"

const REST_TEXT: Record<Rest, string> = {
  deny: "Deny",
  "deny-log": "Deny and log",
  permit: "Permit",
}

export interface RowActions {
  change: (id: string, patch: Partial<AclRule>) => void
  move: (id: string, by: -1 | 1, from: HTMLElement) => void
  remove: (id: string) => void
}

interface RuleListProps {
  checked: readonly CheckedRule[]
  all: boolean
  onAll: () => void
  // the row the test packet stopped at, "rest" for the last line
  matched: number | "rest" | null
  sourcePorts: boolean
  rest: Rest
  onRest: (rest: Rest) => void
  actions: RowActions
}

export function RuleList({
  checked,
  all,
  onAll,
  matched,
  sourcePorts,
  rest,
  onRest,
  actions,
}: RuleListProps) {
  const restId = useId()
  const shown = all ? checked : checked.slice(0, SHOWN)
  const columns = sourcePorts ? COLUMNS_WITH_SOURCE_PORT : COLUMNS
  return (
    <div className="@container">
      <div
        aria-hidden="true"
        className={cn(
          "text-muted-foreground hidden gap-2 border-b pb-1.5 pl-2.5 text-xs @4xl:grid",
          columns
        )}
      >
        <span />
        <span>Action</span>
        <span>Protocol</span>
        <span>Source</span>
        {sourcePorts && <span>Source port</span>}
        <span>Destination</span>
        <span>Port or type</span>
        <span>Log</span>
        <span>Comment</span>
      </div>
      <ol className="divide-y">
        {shown.map((item) => (
          <RuleRow
            key={item.rule.id}
            checked={item}
            last={item.number === checked.length}
            matched={matched === item.number}
            sourcePorts={sourcePorts}
            columns={columns}
            actions={actions}
          />
        ))}
      </ol>
      {shown.length < checked.length && (
        <p className="text-muted-foreground flex flex-wrap items-center gap-2 border-t py-2 text-sm">
          {checked.length - shown.length} more rules are in the config but not drawn here.
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={(event) => {
              anchorFocus(event.currentTarget)
              onAll()
            }}
          >
            Show them
          </Button>
        </p>
      )}
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-l-2 py-2.5 pl-2 text-sm",
          matched === "rest" ? "border-l-link" : "border-l-transparent"
        )}
      >
        <Label htmlFor={restId}>Everything else</Label>
        <Select
          value={rest}
          onValueChange={(value) =>
            onRest(value === "permit" ? "permit" : value === "deny-log" ? "deny-log" : "deny")
          }
        >
          <SelectTrigger id={restId} data-rest className="h-10 w-40 @4xl:h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(REST_TEXT).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">
          {matched === "rest"
            ? "The test packet ends here."
            : "What happens to a packet no rule matches."}
        </span>
      </div>
    </div>
  )
}

interface RuleRowProps {
  checked: CheckedRule
  last: boolean
  matched: boolean
  sourcePorts: boolean
  columns: string
  actions: RowActions
}

const RuleRow = memo(function RuleRow({
  checked,
  last,
  matched,
  sourcePorts,
  columns,
  actions,
}: RuleRowProps) {
  const { rule, number, issues, notes } = checked
  const id = useId()
  const change = (patch: Partial<AclRule>) => actions.change(rule.id, patch)

  // an empty box is not a mistake yet, so it is not painted as one
  const issueOf = (field: RuleField) =>
    issues.find((issue) => issue.field === field && rule[field].trim() !== "") ?? null
  const shownIssues = issues.filter((issue) => rule[issue.field].trim() !== "")

  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return
    // a select opens on alt+down, which is the browser's own habit
    if (event.target instanceof HTMLElement && event.target.role === "combobox") return
    event.preventDefault()
    actions.move(rule.id, event.key === "ArrowUp" ? -1 : 1, event.target as HTMLElement)
  }

  const text = (field: RuleField, label: string, placeholder: string, className?: string) => {
    const issue = issueOf(field)
    const errorId = `${id}-${field}-error`
    return (
      <Cell id={`${id}-${field}`} label={label} number={number} className={className}>
        <Input
          id={`${id}-${field}`}
          value={rule[field]}
          onChange={(event) => change({ [field]: event.target.value })}
          placeholder={placeholder}
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? errorId : undefined}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-10 px-2 font-mono md:text-[0.8125rem] @4xl:h-9"
        />
      </Cell>
    )
  }

  const known = protocolId(rule.protocol)
  const protocol = rule.established ? REPLIES : (known ?? rule.protocol)
  const icmp = known === "icmp"
  const listed = protocol === REPLIES || (PROTOCOL_IDS as readonly string[]).includes(protocol)

  return (
    <li
      onKeyDown={onKeyDown}
      className={cn(
        "border-l-2 py-3 pl-2 @4xl:py-1.5",
        matched ? "border-l-link" : "border-l-transparent"
      )}
    >
      <div
        className={cn(
          "grid grid-cols-2 items-end gap-x-3 gap-y-2 @4xl:items-center @4xl:gap-2",
          columns
        )}
      >
        <span className="tabular text-muted-foreground col-span-2 self-center text-sm @4xl:col-span-1">
          <span className="@4xl:sr-only">Rule </span>
          {number}
        </span>
        <Cell id={`${id}-action`} label="Action" number={number}>
          <Select
            value={rule.action}
            onValueChange={(value) => change({ action: value === "deny" ? "deny" : "permit" })}
          >
            <SelectTrigger id={`${id}-action`} className="h-10 px-2 @4xl:h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="permit">Permit</SelectItem>
              <SelectItem value="deny">Deny</SelectItem>
            </SelectContent>
          </Select>
        </Cell>
        <Cell id={`${id}-protocol`} label="Protocol" number={number}>
          <Select
            value={protocol}
            onValueChange={(value) =>
              change({
                protocol: value === REPLIES ? "tcp" : value,
                established: value === REPLIES,
              })
            }
          >
            <SelectTrigger
              id={`${id}-protocol`}
              aria-invalid={issueOf("protocol") ? true : undefined}
              aria-describedby={issueOf("protocol") ? `${id}-protocol-error` : undefined}
              className="h-10 px-2 @4xl:h-9"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {!listed && <SelectItem value={protocol}>{protocol || "Choose one"}</SelectItem>}
              {PROTOCOL_IDS.map((name) => (
                <SelectItem key={name} value={name}>
                  {name === "ip" ? "any (ip)" : name}
                </SelectItem>
              ))}
              <SelectItem value={REPLIES}>tcp replies</SelectItem>
            </SelectContent>
          </Select>
        </Cell>
        {text("source", "Source", "any", "col-span-2 @4xl:col-span-1")}
        {sourcePorts && text("sourcePort", "Source port", icmp ? "none" : "any")}
        {text("destination", "Destination", "any", "col-span-2 @4xl:col-span-1")}
        {text("port", "Port or type", "any")}
        <Cell id={`${id}-log`} label="Log" number={number}>
          <span className="flex h-10 items-center @4xl:h-9">
            <Checkbox
              id={`${id}-log`}
              checked={rule.log}
              onCheckedChange={(checkedNow) => change({ log: checkedNow === true })}
              className="before:-inset-3"
            />
          </span>
        </Cell>
        <Cell
          id={`${id}-comment`}
          label="Comment"
          number={number}
          className="col-span-2 @4xl:col-span-1"
        >
          <Input
            id={`${id}-comment`}
            value={rule.comment}
            onChange={(event) => change({ comment: event.target.value })}
            maxLength={200}
            autoComplete="off"
            className="h-10 px-2 md:text-sm @4xl:h-9"
          />
        </Cell>
        <div className="col-span-2 flex justify-end @4xl:col-span-1">
          {/* aria-disabled, not disabled: a button that greys out under the finger drops focus */}
          <Button
            type="button"
            variant="ghost"
            aria-label={`Move rule ${number} up`}
            aria-disabled={number === 1}
            onClick={(event) => actions.move(rule.id, -1, event.currentTarget)}
            className="size-11 px-0 aria-disabled:opacity-40 @4xl:size-9"
          >
            <ArrowUp aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-label={`Move rule ${number} down`}
            aria-disabled={last}
            onClick={(event) => actions.move(rule.id, 1, event.currentTarget)}
            className="size-11 px-0 aria-disabled:opacity-40 @4xl:size-9"
          >
            <ArrowDown aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            aria-label={`Delete rule ${number}`}
            onClick={(event) => {
              anchorFocus(event.currentTarget)
              actions.remove(rule.id)
            }}
            className="size-11 px-0 @4xl:size-9"
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
      {(shownIssues.length > 0 || notes.length > 0 || matched) && (
        <div className="space-y-1 pt-1.5 text-sm @4xl:pl-9">
          {shownIssues.map((issue) => {
            const errorId = `${id}-${issue.field}-error`
            return (
              <p key={issue.field} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span id={errorId} role="status" className="text-destructive">
                  {issue.message}
                </span>
                {issue.fix && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      document.getElementById(`${id}-${issue.field}`)?.focus()
                      change({ [issue.field]: issue.fix })
                    }}
                  >
                    Use {issue.fix}
                  </Button>
                )}
              </p>
            )
          })}
          {notes.map((note) => (
            <p key={note} className="text-muted-foreground">
              {note}
            </p>
          ))}
          {matched && <p className="text-link">The test packet stops here.</p>}
        </div>
      )}
    </li>
  )
})

function Cell({
  id,
  label,
  number,
  className,
  children,
}: {
  id: string
  label: string
  number: number
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn("min-w-0 space-y-1 @4xl:space-y-0", className)}>
      <Label htmlFor={id} className="text-muted-foreground text-xs font-normal @4xl:sr-only">
        {label}
        <span className="sr-only"> of rule {number}</span>
      </Label>
      {children}
    </div>
  )
}
