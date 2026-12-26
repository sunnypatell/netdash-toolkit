"use client"

import { useMemo, useState } from "react"
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Network } from "lucide-react"
import { EmptyResult } from "@/components/net/run-status"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ToolHeader } from "@/components/ui/tool-header"
import { counted } from "@/lib/cidr-workbench"
import { bigIntToAddress, formatBlock, parsePrefix } from "@/lib/net/cidr"
import { planCsv, planJson, planMarkdown } from "@/lib/vlsm-export"
import {
  GATEWAYS,
  parseRequests,
  planSentence,
  planSubnets,
  requestLine,
  type GatewayRule,
  type RequestProblem,
} from "@/lib/vlsm-utils"
import { NeedsTable, PlanResults } from "./results"

const DEFAULT_PARENT = "10.0.0.0/20"
const DEFAULT_LIST = "Main office 120\nBranch office 50\nDMZ 10\nRouter link /30\n"
const GROWTH = [0, 10, 20, 30, 50, 100]
const BARE = { 4: 24, 6: 48 }
// a saved item keeps its link up to 2,000 characters, and the parent needs some of that
const LINK_MAX = 1500

const GATEWAY_TEXT: Record<GatewayRule, string> = {
  first: "First usable address",
  last: "Last usable address",
  none: "Do not reserve one",
}

export function VLSMPlanner() {
  const [query, setQuery] = useQueryStates(
    {
      q: parseAsString,
      need: parseAsString,
      growth: parseAsInteger.withDefault(0),
      gw: parseAsStringLiteral(GATEWAYS),
      // links saved before the parent became one field
      tab: parseAsString,
      network: parseAsString,
      prefix: parseAsString,
    },
    { history: "replace" }
  )
  const [long, setLong] = useState<string | null>(null)

  const legacy = query.network !== null || query.prefix !== null
  const parentText =
    query.q ?? (legacy ? `${query.network ?? "10.0.0.0"}/${query.prefix ?? "20"}` : DEFAULT_PARENT)
  // a long list leaves an empty parameter behind, so a new link still replaces it
  const longList = query.need === "" ? long : null
  const list = longList ?? query.need ?? DEFAULT_LIST
  const growth = Math.min(Math.max(query.growth, 0), 1000)
  // those links were planned without a gateway, and must still give the same subnets
  const gateway = query.gw ?? (legacy ? "none" : "first")

  const setParent = (q: string) =>
    void setQuery({ q, gw: gateway, tab: null, network: null, prefix: null })
  const setList = (text: string) => {
    const fits =
      text.length <= LINK_MAX && new URLSearchParams({ need: text }).toString().length <= LINK_MAX
    setLong(fits ? null : text)
    void setQuery({ need: fits ? text : "" })
  }

  const parsed = parentText.trim() ? parsePrefix(parentText, BARE) : null
  const parentCidr = parsed?.ok ? formatBlock(parsed.block) : null
  const { requests, problems } = useMemo(() => parseRequests(list), [list])

  // derived, so a list that no longer fits can never sit beside a stale plan
  const result = useMemo(() => {
    const parent = parentCidr ? parsePrefix(parentCidr, BARE) : null
    if (!parent?.ok || requests.length === 0) return null
    return planSubnets(parent.block, requests, { growth, gateway })
  }, [parentCidr, requests, growth, gateway])
  const plan = result?.ok ? result.plan : null
  const v6 = parsed?.ok === true && parsed.block.version === 6
  const hostCounts = requests.some((request) => request.hosts !== undefined)

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Network}
        title="VLSM Planner"
        description="Fit named subnets into one block, largest first, and see what is left"
        actions={
          <>
            <LoadFromProject
              itemType="vlsm"
              size="sm"
              onLoad={(data) => {
                const saved = readSaved(data)
                if (!saved) return false
                void setQuery({
                  q: saved.parent,
                  growth: saved.growth,
                  gw: saved.gateway,
                  tab: null,
                  network: null,
                  prefix: null,
                })
                setList(saved.list)
              }}
            />
            <ExportMenu
              name="vlsm-plan"
              disabled={!plan}
              formats={[
                csvFormat(() => planCsv(plan!)),
                {
                  label: "Markdown",
                  extension: "md",
                  mime: "text/plain",
                  build: () => planMarkdown(plan!),
                },
                jsonFormat(() => planJson(plan!)),
              ]}
            />
            {plan && (
              <SaveToProject
                itemType="vlsm"
                itemName={`Plan for ${formatBlock(plan.parent)}`}
                itemData={{
                  baseNetwork: bigIntToAddress(plan.parent.base, plan.parent.version),
                  basePrefix: plan.parent.prefix,
                  list,
                  growth,
                  gateway,
                  plan: planJson(plan),
                }}
                toolSource="VLSM Planner"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="max-w-3xl space-y-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem_13rem]">
          <Field label="Parent network" error={parsed && !parsed.ok ? parsed.error : null}>
            {(control) => (
              <Input
                {...control}
                value={parentText}
                onChange={(event) => setParent(event.target.value)}
                placeholder={DEFAULT_PARENT}
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <Field label="Room to grow">
            {(control) => (
              <Select
                value={String(growth)}
                onValueChange={(value) => void setQuery({ growth: Number(value) })}
              >
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...GROWTH, growth])]
                    .sort((a, b) => a - b)
                    .map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {value === 0 ? "None" : `${value}%`}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <Field label="Gateway">
            {(control) => (
              <Select
                value={v6 && gateway === "last" ? "first" : gateway}
                onValueChange={(value) =>
                  void setQuery({ gw: GATEWAYS.find((rule) => rule === value) ?? "first" })
                }
              >
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {GATEWAYS.filter((rule) => !(v6 && rule === "last")).map((rule) => (
                    <SelectItem key={rule} value={rule}>
                      {GATEWAY_TEXT[rule]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>

        <Field
          label="Subnets you need"
          hint={
            <>
              One per line: a name, then hosts or a prefix. Also{" "}
              <span className="font-mono">Links /31 x4</span> for four of them, and{" "}
              <span className="font-mono">Old LAN 10.0.4.0/24</span> to keep one where it is.
              {longList !== null &&
                " This list is too long for the link, so a shared link opens without it."}
            </>
          }
          error={
            requests.length === 0 && problems.length > 0
              ? `No line could be read. ${problems[0].reason}`
              : null
          }
        >
          {(control) => (
            <Textarea
              {...control}
              value={list}
              onChange={(event) => setList(event.target.value)}
              placeholder={DEFAULT_LIST}
              autoComplete="off"
              spellCheck={false}
              className="max-h-96 min-h-36 overflow-auto font-mono md:text-sm"
            />
          )}
        </Field>
        <Problems problems={problems} />
        {hostCounts && (
          <p className="text-muted-foreground text-sm">
            {v6
              ? "Host counts do not change an IPv6 subnet: each gets a /64, the size address autoconfiguration needs."
              : gateway === "none"
                ? "Host counts are used as given, so 2 hosts get a /31."
                : "The gateway is counted on top of the hosts you ask for."}
          </p>
        )}
      </div>

      {!result ? (
        <EmptyResult>
          {parsed && !parsed.ok
            ? "Fix the parent network to see the plan."
            : !parsed
              ? "Enter the block to divide, such as 10.0.0.0/20 or 2001:db8::/48."
              : "List the subnets you need, one per line, and the plan appears here."}
        </EmptyResult>
      ) : result.ok ? (
        <div className="space-y-8">
          <Answer spoken={planSentence(result.plan)}>{planSentence(result.plan)}</Answer>
          <PlanResults plan={result.plan} />
        </div>
      ) : (
        <div className="space-y-8">
          <div className="space-y-3">
            <Answer
              spoken={[result.reason, ...result.ways].join(" ")}
              className="border-destructive border-l-2 pl-3"
            >
              <p>{result.reason}</p>
              {result.ways.map((way) => (
                <p key={way} className="text-muted-foreground mt-1 text-base">
                  {way}
                </p>
              ))}
            </Answer>
            {result.parent && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setParent(formatBlock(result.parent!))}
              >
                Plan in {formatBlock(result.parent)} instead
              </Button>
            )}
          </div>
          {result.needs.length > 0 && <NeedsTable needs={result.needs} />}
        </div>
      )}
    </div>
  )
}

function Problems({ problems }: { problems: readonly RequestProblem[] }) {
  if (problems.length === 0) return null
  return (
    <div className="border-warning border-l-2 pl-3 text-sm">
      <p className="font-medium">{counted(problems.length, "line")} not used</p>
      <ul className="scrollbar-slim text-muted-foreground mt-1 max-h-48 space-y-1 overflow-y-auto">
        {problems.map((problem) => (
          <li key={problem.line} className="break-words">
            <span className="text-foreground">Line {problem.line}</span>{" "}
            <span className="text-foreground font-mono">{problem.text}</span>: {problem.reason}
          </li>
        ))}
      </ul>
    </div>
  )
}

interface SavedPlan {
  parent: string
  list: string
  growth: number
  gateway: GatewayRule
}

// older items hold rows of name and host count, planned with no gateway
function readSaved(data: Record<string, unknown>): SavedPlan | null {
  const { baseNetwork, basePrefix } = data
  if (typeof baseNetwork !== "string" || basePrefix === undefined || basePrefix === null)
    return null
  const rows = Array.isArray(data.requirements)
    ? (data.requirements as Array<Record<string, unknown> | null>)
    : []
  if (typeof data.list !== "string" && rows.length === 0) return null
  return {
    parent: `${baseNetwork}/${String(basePrefix)}`,
    list:
      typeof data.list === "string"
        ? data.list
        : rows
            .map((row) =>
              requestLine({
                name: typeof row?.name === "string" ? row.name : "",
                hosts: typeof row?.hostsRequired === "number" ? row.hostsRequired : undefined,
                note: typeof row?.description === "string" ? row.description : undefined,
              })
            )
            .join("\n"),
    growth: typeof data.growth === "number" ? data.growth : 0,
    gateway: GATEWAYS.find((rule) => rule === data.gateway) ?? "none",
  }
}
