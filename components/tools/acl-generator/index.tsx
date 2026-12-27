"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Plus, Shield } from "lucide-react"
import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ProblemList } from "@/components/tools/vlan-manager/problem-list"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat } from "@/components/ui/export-menu"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { ToolHeader } from "@/components/ui/tool-header"
import { parsePacket } from "@/lib/acl/analyse"
import {
  DIRECTIONS,
  RESTS,
  blankRule,
  type AclKind,
  type AclRule,
  type AclSpec,
  type Direction,
  type Rest,
} from "@/lib/acl/model"
import {
  decodeRules,
  encodeRules,
  readSavedRules,
  type ParsedAcl,
  type UnreadLine,
} from "@/lib/acl/parse"
import {
  ACL_PLATFORMS,
  buildAcl,
  platformById,
  reviewOnPlatform,
  testOnPlatform,
} from "@/lib/acl/platforms"
import { checkRules } from "@/lib/acl/resolve"
import { counted } from "@/lib/cidr-workbench"
import { toCsv } from "@/lib/csv"
import { nextId } from "@/lib/id"
import { Config, type ConfigSettings } from "./config"
import { PacketTest } from "./packet-test"
import { QuickAdd } from "./quick-add"
import { RuleList, SHOWN, type RowActions } from "./rule-list"

const SAMPLE = decodeRules(`allow tcp any 192.0.2.10 80,443 # public web site
allow tcp 10.0.0.0/8 192.0.2.10 22 log # admins only
deny tcp any any 135-139,445 log # windows file sharing
allow udp any 192.0.2.53 53 # dns`)
const SAMPLE_PACKET = "tcp 198.51.100.7 192.0.2.10 443"

// a saved item keeps its link up to 2,000 characters, and the other fields need some of that
const LINK_MAX = 1500
const KINDS = ["extended", "standard"] as const satisfies readonly AclKind[]
const DEFAULT_NAME: Record<AclKind, string> = { extended: "OUTSIDE-IN", standard: "MGMT" }

interface Snapshot {
  rules: AclRule[]
  sample: boolean
  // an import also takes the list's name, direction and last line
  fields: { name: string | null; type: AclKind; dir: Direction | null; end: Rest }
}

interface Notice {
  text: string
  undo?: Snapshot
  // set when an import went below rules that were already here
  only?: AclRule[]
  unread?: UnreadLine[]
}

export function ACLGenerator() {
  const [query, setQuery] = useQueryStates(
    {
      platform: parseAsString.withDefault("cisco-ios"),
      name: parseAsString,
      type: parseAsStringLiteral(KINDS).withDefault("extended"),
      dir: parseAsStringLiteral(DIRECTIONS),
      if: parseAsString.withDefault(""),
      end: parseAsStringLiteral(RESTS).withDefault("deny"),
      rules: parseAsString,
      packet: parseAsString,
    },
    { history: "replace" }
  )
  // rows keep their identity here while the link keeps a copy
  const [edited, setEdited] = useState<AclRule[] | null>(null)
  const [unlinked, setUnlinked] = useState(false)
  const [withSourcePorts, setWithSourcePorts] = useState(false)
  const [all, setAll] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const list = useRef<HTMLDivElement>(null)

  const linked = useMemo(
    () => (query.rules === null ? null : decodeRules(query.rules)),
    [query.rules]
  )
  const rules = edited ?? linked ?? SAMPLE
  const sample = edited === null && linked === null

  const platform = platformById(query.platform) ?? ACL_PLATFORMS[0]
  const kind: AclKind = platform.standard ? query.type : "extended"
  const direction: Direction =
    query.dir !== null && platform.directions.includes(query.dir)
      ? query.dir
      : platform.directions[0]
  const name = query.name ?? DEFAULT_NAME[kind]
  const settings: ConfigSettings = {
    platform: platform.id,
    name,
    type: kind,
    dir: direction,
    if: query.if,
  }

  const commit = (next: AclRule[], patch: Parameters<typeof setQuery>[0] = {}) => {
    const text = encodeRules(next)
    const fits = new URLSearchParams({ rules: text }).toString().length <= LINK_MAX
    setEdited(next)
    setUnlinked(!fits)
    void setQuery({ ...patch, rules: fits ? text : "" })
  }
  // undo, clear and the like remove or disable their own button
  const focusList = () => list.current?.focus()
  const restore = (from: Snapshot) => {
    focusList()
    setNotice({ text: "Undone." })
    if (!from.sample) return commit(from.rules, from.fields)
    setEdited(null)
    setUnlinked(false)
    void setQuery({ ...from.fields, rules: null })
  }
  const now: Snapshot = {
    rules,
    sample,
    fields: { name: query.name, type: query.type, dir: query.dir, end: query.end },
  }

  const add = (parsed: ParsedAcl) => {
    const found = counted(parsed.rules.length, "rule")
    const single = parsed.rules.length === 1 && parsed.name === null && parsed.unread.length === 0
    const others = parsed.others.length
      ? ` It also holds ${parsed.others.join(", ")}, which ${parsed.others.length === 1 ? "was" : "were"} left out.`
      : ""
    const fresh = sample || rules.length === 0
    commit(
      fresh ? parsed.rules : [...rules, ...parsed.rules],
      fresh
        ? {
            name: parsed.name ?? query.name,
            type: parsed.kind ?? query.type,
            dir: parsed.direction ?? query.dir,
            // a list ends in a deny even when it does not say so
            end: parsed.rest ?? (parsed.name === null ? query.end : "deny"),
          }
        : {}
    )
    setNotice({
      text: single
        ? sample
          ? "Your first rule replaced the example."
          : `Added as rule ${rules.length + 1}.`
        : `Read ${found}${parsed.name ? ` from ${parsed.name}` : ""}${fresh ? "" : `, added after your ${rules.length}`}.${parsed.reordered ? " They are in the order of their line numbers." : ""}${others}`,
      undo: now,
      only: fresh || single ? undefined : parsed.rules,
      unread: parsed.unread,
    })
  }

  // rows are memoised, so they get one set of actions that always sees the latest rules
  const latest = useRef({ rules, commit, now })
  useEffect(() => {
    latest.current = { rules, commit, now }
  })
  const [actions] = useState<RowActions>(() => ({
    change: (id, patch) => {
      const { rules, commit } = latest.current
      commit(rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)))
    },
    move: (id, by, from) => {
      const { rules, commit } = latest.current
      const at = rules.findIndex((rule) => rule.id === id)
      const to = at + by
      if (at < 0 || to < 0 || to >= rules.length) return
      const next = [...rules]
      next.splice(to, 0, ...next.splice(at, 1))
      flushSync(() => {
        commit(next)
        if (to >= SHOWN) setAll(true)
        setNotice({ text: `Rule ${at + 1} is now rule ${to + 1}.` })
      })
      // moving a node in the page can drop its focus
      from.focus()
    },
    remove: (id) => {
      const { rules, commit, now } = latest.current
      const at = rules.findIndex((rule) => rule.id === id)
      commit(rules.filter((rule) => rule.id !== id))
      setNotice({ text: `Rule ${at + 1} deleted.`, undo: now })
    },
  }))

  const checked = useMemo(() => checkRules(rules), [rules])
  const resolved = useMemo(() => checked.flatMap((item) => item.resolved ?? []), [checked])
  const unresolved = checked.filter((item) => !item.resolved).map((item) => item.number)
  const partial = unresolved.length > 0
  const spec = useMemo<AclSpec>(
    () => ({ name, kind, direction, iface: query.if, rest: query.end, rules: resolved }),
    [name, kind, direction, query.if, query.end, resolved]
  )
  const output = useMemo(
    () => (!partial && resolved.length > 0 ? buildAcl(platform, spec) : null),
    [partial, resolved, platform, spec]
  )
  const findings = useMemo(
    () => reviewOnPlatform(platform, spec, output, partial),
    [platform, spec, output, partial]
  )
  const permitRest = () => {
    // the button goes away with its finding
    list.current?.querySelector<HTMLElement>("[data-rest]")?.focus()
    void setQuery({ end: "permit" })
    setNotice(null)
  }

  const blocked =
    rules.length === 0
      ? "Add a rule and the config appears here."
      : unresolved.length > 0
        ? `Finish ${unresolved.length === 1 ? "rule" : "rules"} ${unresolved.slice(0, 5).join(", ")}${unresolved.length > 5 ? " and others" : ""} to see the config.`
        : null

  const packetText = query.packet ?? (sample ? SAMPLE_PACKET : "")
  const packet = packetText.trim() ? parsePacket(packetText) : null
  const verdict =
    packet?.ok && rules.length > 0
      ? testOnPlatform(platform, spec, packet.packet, output ?? undefined)
      : null

  const sentence = [
    `${counted(rules.length, "rule")}, then ${query.end === "permit" ? "everything else is permitted" : `everything else is denied${query.end === "deny-log" ? " and logged" : ""}`}.`,
    unresolved.length > 0
      ? `${unresolved.length === 1 ? `Rule ${unresolved[0]} is` : `${unresolved.length} rules are`} not finished.`
      : findings.length > 0
        ? `${counted(findings.length, "thing")} to look at.`
        : "No rule hides another.",
  ].join(" ")

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Shield}
        title="ACL Generator"
        description="Write the rules once, see what they hide, and get them for your firewall or router"
        actions={
          <>
            <LoadFromProject
              itemType="acl"
              size="sm"
              onLoad={(data) => {
                const text = (value: unknown) => (typeof value === "string" ? value : null)
                const saved = readSavedRules(data.rules)
                if (saved.length === 0) return false
                commit(saved, {
                  platform: platformById(text(data.platform) ?? "")?.id ?? null,
                  name: text(data.aclName),
                  type: data.aclType === "standard" ? "standard" : "extended",
                  dir: DIRECTIONS.find((item) => item === data.direction) ?? null,
                  if: text(data.interface),
                  end: RESTS.find((item) => item === data.rest) ?? null,
                  ...(typeof data.packet === "string" && { packet: data.packet }),
                })
                setNotice({ text: `Loaded ${counted(saved.length, "rule")}.`, undo: now })
              }}
            />
            <ExportMenu
              name={`acl-${name}`}
              disabled={!output?.text}
              formats={[
                {
                  label: `${platform.label} config`,
                  extension: platform.extension,
                  mime: platform.mime,
                  build: () => output!.text,
                },
                csvFormat(() => rulesCsv(rules)),
              ]}
            />
            {output && (
              <SaveToProject
                itemType="acl"
                itemName={`ACL ${name} (${platform.label})`}
                itemData={{
                  aclName: name,
                  aclType: kind,
                  platform: platform.id,
                  direction,
                  interface: query.if,
                  rest: query.end,
                  packet: packetText,
                  rules: rules.map(({ id: _id, ...rule }) => rule),
                  generatedConfig: output.text,
                }}
                toolSource="ACL Generator"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="space-y-3">
        <QuickAdd onAdd={add} />
        <NoticeLine
          notice={notice}
          onUndo={restore}
          onOnly={(only) => {
            focusList()
            commit(only)
            setNotice({ text: `Kept ${counted(only.length, "rule")}.`, undo: now })
          }}
        />
      </div>

      <div className="space-y-8">
        <Section
          title="Rules"
          description={
            unlinked && (
              <span data-not-in-link>
                This list is too long for the link, so a shared link opens without it.
              </span>
            )
          }
          aside={
            <span className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={withSourcePorts || rules.some((rule) => rule.sourcePort)}
                onClick={() => setWithSourcePorts((value) => !value)}
                className="aria-pressed:bg-accent/10"
              >
                Source ports
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  focusList()
                  commit([])
                  setNotice({ text: "All rules deleted.", undo: now })
                }}
                disabled={rules.length === 0}
              >
                Clear
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  flushSync(() => {
                    commit([...rules, blankRule(nextId("acl"))])
                    if (rules.length >= SHOWN) setAll(true)
                  })
                  list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus()
                }}
              >
                <Plus aria-hidden="true" />
                Blank rule
              </Button>
            </span>
          }
        >
          <div
            ref={list}
            data-focus-anchor
            tabIndex={-1}
            role="group"
            aria-label="Rules, first match wins"
            className="outline-none"
          >
            {rules.length === 0 ? (
              <EmptyResult>
                Type a rule above, such as allow tcp any 192.0.2.10 443, or paste an ACL.
              </EmptyResult>
            ) : (
              <RuleList
                checked={checked}
                all={all}
                onAll={() => setAll(true)}
                matched={verdict && !verdict.because ? (verdict.rule?.number ?? "rest") : null}
                sourcePorts={withSourcePorts || rules.some((rule) => rule.sourcePort)}
                rest={query.end}
                onRest={(end: Rest) => void setQuery({ end })}
                actions={actions}
              />
            )}
          </div>
        </Section>

        {rules.length > 0 && (
          <div className="space-y-3">
            <Answer spoken={sentence}>{sentence}</Answer>
            {findings.length > 0 && (
              <FindingList
                findings={findings}
                action={({ id }) =>
                  id === "no-permit" &&
                  !platform.allowOnly && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={permitRest}
                      className="mt-1"
                    >
                      Permit everything else
                    </Button>
                  )
                }
              />
            )}
          </div>
        )}

        <Config
          platform={platform}
          settings={settings}
          onChange={(patch) => void setQuery(patch)}
          output={output}
          blocked={blocked}
        />

        {rules.length > 0 && (
          <PacketTest
            text={packetText}
            onText={(value) => void setQuery({ packet: value })}
            parsed={packet}
            verdict={verdict}
            skipped={unresolved}
          />
        )}
      </div>
    </div>
  )
}

function NoticeLine({
  notice,
  onUndo,
  onOnly,
}: {
  notice: Notice | null
  onUndo: (from: Snapshot) => void
  onOnly: (rules: AclRule[]) => void
}) {
  const noticeId = useId()
  const unread = notice?.unread ?? []
  return (
    <div className={notice ? "space-y-2 text-sm" : undefined}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p id={noticeId} role="status" className="text-muted-foreground">
          {notice?.text}
          {unread.length > 0 && ` ${counted(unread.length, "line")} not used.`}
        </p>
        {notice?.only && (
          <Button type="button" variant="outline" size="sm" onClick={() => onOnly(notice.only!)}>
            Keep only the new ones
          </Button>
        )}
        {notice?.undo && (
          <Button type="button" variant="outline" size="sm" onClick={() => onUndo(notice.undo!)}>
            Undo
          </Button>
        )}
      </div>
      {unread.length > 0 && (
        <ProblemList
          id={noticeId}
          items={unread.map(({ line, text, reason }) => ({ where: `Line ${line}`, text, reason }))}
        />
      )}
    </div>
  )
}

const rulesCsv = (rules: readonly AclRule[]): string =>
  toCsv(
    [
      "Rule",
      "Action",
      "Protocol",
      "Source",
      "Source port",
      "Destination",
      "Port or type",
      "Established",
      "Log",
      "Comment",
    ],
    rules.map((rule, index) => [
      index + 1,
      rule.action,
      rule.protocol,
      rule.source,
      rule.sourcePort,
      rule.destination,
      rule.port,
      rule.established ? "yes" : "no",
      rule.log ? "yes" : "no",
      rule.comment,
    ])
  )
