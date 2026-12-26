"use client"

import type { ChangeEvent, ClipboardEvent, ReactNode, Ref } from "react"
import { Search, X } from "lucide-react"
import { AppLink } from "@/components/app-link"
import { BitRuler } from "@/components/ui/bit-ruler"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { useEarlyText } from "@/components/ui/use-early-text"
import type { Omnibox } from "@/components/use-omnibox"
import { loadQuickAnswer } from "@/components/use-quick-answer"
import { useSettledText } from "@/components/use-settled-text"
import { isOffSite, type OmniItem } from "@/lib/omnibox"
import { tools } from "@/lib/tool-registry"
import { cn } from "@/lib/utils"

const FACTS_IN_PALETTE = 4
// a one-line field drops line breaks, and nobody can read a whole certificate in it anyway
const FIELD_MAX = 2048

// a count is read with separators and pasted into a spreadsheet without them
const plain = (value: string) =>
  /^\d{1,3}(?:,\d{3})+$/.test(value) ? value.replaceAll(",", "") : value

function sizeOf(text: string): string {
  const lines = text.split(/\r\n|\r|\n/).length
  const size =
    text.length < 1000
      ? `${text.length} characters`
      : `${(text.length / 1000).toFixed(1)}k characters`
  return lines > 1 ? `${lines.toLocaleString("en-US")} lines, ${size}` : size
}

interface FieldProps {
  omni: Omnibox
  inputRef?: Ref<HTMLInputElement>
  className?: string
  // a key hint, or the way out
  children?: ReactNode
}

export function OmniField({ omni, inputRef, className, children }: FieldProps) {
  const { held, typed, listId } = omni
  const heldId = `${listId}-held`
  const onChange = (event: ChangeEvent<HTMLInputElement>) => omni.setText(event.target.value)
  const field = useEarlyText({ value: typed, onChange }, inputRef)
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text/plain").trim()
    if (text.length <= FIELD_MAX && !/[\r\n]/.test(text)) return
    event.preventDefault()
    omni.hold(text)
  }
  const full = held !== null || typed !== ""

  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault()
        void omni.submit()
      }}
      className={cn("flex items-center gap-2 pr-1.5 pl-3.5", className)}
    >
      <Search className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      {held !== null && (
        <span id={heldId} className="bg-muted shrink-0 rounded px-2 py-1 text-sm">
          Pasted, {sizeOf(held)}
        </span>
      )}
      <input
        ref={field}
        role="combobox"
        aria-label={`Look up a host, address or network, or search ${tools.length} tools`}
        aria-expanded={omni.groups.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={omni.active ? omni.optionId(omni.active) : undefined}
        aria-describedby={held !== null ? heldId : undefined}
        value={typed}
        onChange={onChange}
        onKeyDown={omni.onKeyDown}
        onPaste={onPaste}
        onFocus={() => void loadQuickAnswer().catch(() => {})}
        placeholder={held === null ? "Host, address, network or tool name" : undefined}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        // 16px or safari zooms the page on focus
        className="placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent text-base outline-none"
      />
      {full && (
        <Button type="button" variant="ghost" size="icon" onClick={omni.clear} aria-label="Clear">
          <X aria-hidden="true" />
        </Button>
      )}
      {children}
    </form>
  )
}

// what the text is, worked out in this tab; the tools below take it from there
export function OmniAnswer({ omni, compact = false }: { omni: Omnibox; compact?: boolean }) {
  const { answer } = omni
  if (!answer) return null
  const facts = compact ? answer.facts.slice(0, FACTS_IN_PALETTE) : answer.facts

  return (
    <section aria-label={answer.title} className={compact ? "px-4 pt-3 pb-2" : "pt-5 pb-3"}>
      <h2 className={cn("font-semibold break-words", compact ? "text-sm" : "text-lg")}>
        {answer.title}
      </h2>
      {answer.bits && !compact && (
        <div className="pt-3 pb-1">
          <BitRuler address={answer.bits.address} prefix={answer.bits.prefix} />
        </div>
      )}
      {facts.length > 0 && (
        <dl className={cn("grid gap-x-8 sm:grid-cols-2", compact ? "pt-1" : "pt-2")}>
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex min-h-9 min-w-0 items-center gap-3 border-b last:border-b-0 sm:nth-last-2:odd:border-b-0"
            >
              <dt className="text-muted-foreground w-28 shrink-0 text-sm">{fact.label}</dt>
              <dd className="tabular min-w-0 flex-1 py-1 font-mono text-sm break-words">
                {fact.value}
              </dd>
              <dd className="shrink-0">
                <CopyButton
                  value={plain(fact.value)}
                  label={fact.label.toLowerCase()}
                  size="icon-sm"
                />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

function Option({ omni, item }: { omni: Omnibox; item: OmniItem }) {
  const active = omni.active?.id === item.id
  const shared = {
    id: omni.optionId(item),
    role: "option",
    "aria-selected": active,
    "data-selected": active,
    tabIndex: -1,
    onClick: omni.onOptionClick(item),
    className: cn(
      "flex min-h-11 w-full scroll-my-20 items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm sm:min-h-9",
      active ? "bg-accent text-accent-foreground" : "hover:bg-foreground/5"
    ),
  }
  const body = (
    <>
      <span className="grid min-w-0 flex-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:items-baseline sm:gap-4">
        <span className="font-medium break-words">
          {item.label}
          {isOffSite(item) && <span className="sr-only"> (opens in a new tab)</span>}
        </span>
        {item.detail && (
          <span className={cn("truncate text-[0.8125rem]", active ? "" : "text-muted-foreground")}>
            {item.detail}
          </span>
        )}
      </span>
      <kbd
        aria-hidden="true"
        className={cn("hidden shrink-0 text-xs sm:inline", !active && "sm:invisible")}
      >
        Enter
      </kbd>
    </>
  )
  if (!item.href)
    return (
      <button type="button" {...shared}>
        {body}
      </button>
    )
  if (item.external)
    return (
      <a href={item.href} {...shared}>
        {body}
      </a>
    )
  return (
    <AppLink href={item.href} {...shared}>
      {body}
    </AppLink>
  )
}

export function OmniResults({ omni, className }: { omni: Omnibox; className?: string }) {
  const { groups, listId, query, problem, hint, waiting, failed } = omni
  return (
    <div className={className}>
      {problem && groups.length > 0 && <p className="px-3 pt-4 text-sm font-medium">{problem}</p>}
      {query && groups.length === 0 && (
        <div className="px-3 py-6 text-sm">
          <p className="font-medium">
            {problem ?? hint ?? waiting ?? "Nothing here goes by that name"}
          </p>
          {(failed || !waiting) && (
            <p className="text-muted-foreground mt-1 text-pretty">
              {failed
                ? "Check your connection and type it again. Tool names like dns or subnet still work."
                : "Try a domain, an address, a prefix like 10.0.0.0/22, an AS number, or a word like dns, vlan or hash."}
            </p>
          )}
        </div>
      )}
      <div
        id={listId}
        role="listbox"
        aria-label={query ? "Results" : "Tools and pages"}
        hidden={groups.length === 0}
      >
        {groups.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`${listId}-${group.id}`}>
            <div
              id={`${listId}-${group.id}`}
              role="presentation"
              className="text-muted-foreground px-3 pt-3 pb-1 text-xs font-medium"
            >
              {group.label}
            </div>
            {group.items.map((item) => (
              <Option key={item.id} omni={omni} item={item} />
            ))}
          </div>
        ))}
      </div>
      <OmniStatus text={omni.spoken} />
    </div>
  )
}

function OmniStatus({ text }: { text: string }) {
  const settled = useSettledText(text)
  return (
    <p role="status" className="sr-only">
      {settled}
    </p>
  )
}
