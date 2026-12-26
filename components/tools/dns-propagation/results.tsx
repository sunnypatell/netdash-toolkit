import { Entity } from "@/components/net/entity"
import { ProbeNote } from "@/components/net/probe-note"
import { RunError } from "@/components/net/run-status"
import { Facts, Section } from "@/components/net/section"
import { Badge } from "@/components/ui/badge"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  matchesExpected,
  type Authority,
  type Group,
  type GroupState,
  type Propagation,
  type Verdict,
  type Vote,
} from "@/lib/net/dns-propagation"
import { joinList, ttlText } from "@/lib/net/dns-records"
import { placeName } from "@/lib/net/globalping/locations"
import { cn } from "@/lib/utils"
import { AnswerMap, STATE_MARK } from "./map"

const STATE_TEXT: Record<GroupState, string> = {
  current: "Same as the domain's own name servers",
  old: "Old answer",
  regional: "Also from the domain's own name servers",
  filtered: "Blocked by that network",
  unclear: "Different answer",
}

function stateText(group: Group, { truthKnown, alone }: { truthKnown: boolean; alone: boolean }) {
  if (group.state !== "unclear" || truthKnown) return STATE_TEXT[group.state]
  return alone ? "The same from everyone" : "Not compared with the domain's own name servers"
}

export function PropagationResults({
  run,
  verdict,
  busy,
  expected,
}: {
  run: Propagation
  verdict: Verdict
  busy: boolean
  expected: string
}) {
  const { groups, failed, notes } = verdict
  const waiting = run.votes.filter((vote) => vote.pending)
  const wanted = expected.trim()
  const matching = wanted ? groups.filter((group) => matchesExpected(run.type, group, wanted)) : []
  const withValue = matching.reduce((sum, group) => sum + group.votes.length, 0)
  const answered = groups.reduce((sum, group) => sum + group.votes.length, 0)
  const context = {
    truthKnown: run.authorities.some((entry) => entry.answer),
    alone: groups.length === 1,
  }
  const places = run.votes.filter((vote) => vote.kind === "place").length
  const legend = new Map<string, Group[]>()
  for (const group of groups) {
    const text = stateText(group, context)
    legend.set(text, [...(legend.get(text) ?? []), group])
  }
  // whoever is behind is what people came to see
  const listed = [
    ...groups.filter((group) => group.state === "old"),
    ...groups.filter((group) => group.state !== "old"),
  ]

  return (
    <div className="space-y-8" aria-busy={busy}>
      <div className="max-w-prose space-y-2 text-sm text-pretty empty:hidden">
        {!busy && wanted && answered > 0 && (
          <p className="font-medium">
            {withValue === answered
              ? `Every answer has the value you expect.`
              : withValue === 0
                ? `No answer has the value you expect.`
                : `${withValue} of ${answered} answers have the value you expect.`}
          </p>
        )}
        {!busy && notes.map((note) => <p key={note}>{note}</p>)}
        {!busy && run.missing.length > 0 && (
          <p className="text-muted-foreground">
            No probe was free in {joinList(run.missing.map(placeName))}.
          </p>
        )}
      </div>
      {run.probeError !== null && !busy && <RunError error={run.probeError} />}

      <div className="grid items-start gap-8 xl:grid-cols-2">
        <div className="space-y-6 xl:sticky xl:top-6">
          <div className={cn("space-y-3", places === 0 && !busy && "hidden")}>
            <AnswerMap
              groups={groups}
              votes={run.votes}
              label={`Map of ${places} places, lettered by the answer each one got. The table lists every place.`}
            />
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {[...legend].map(([text, members]) => (
                <li key={text} className="flex flex-wrap items-center gap-1.5">
                  {members.map((group) => (
                    <Letter key={group.key} group={group} />
                  ))}
                  {text}
                </li>
              ))}
              {failed.length > 0 && (
                <li className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="border-destructive text-destructive flex size-4.5 items-center justify-center rounded-[3px] border font-mono text-xs font-bold"
                  >
                    {"\u00d7"}
                  </span>
                  No answer
                </li>
              )}
            </ul>
          </div>
          <Authorities run={run} groups={groups} busy={busy} />
        </div>

        <Section
          title="By answer"
          aside={
            !busy && answered > 0 && <CopyButton value={toText(run, verdict)} label="results" />
          }
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>From</TableHead>
                <TableHead className="max-sm:hidden">Resolver</TableHead>
                <TableHead className="text-right">TTL left</TableHead>
              </TableRow>
            </TableHeader>
            {listed.map((group) => (
              <TableBody key={group.key} className="border-b last:border-0">
                <TableRow className="bg-muted/50">
                  <TableHead
                    colSpan={3}
                    scope="rowgroup"
                    className="h-auto py-2 font-normal whitespace-normal"
                  >
                    <GroupHead
                      group={group}
                      state={stateText(group, context)}
                      expected={matching.includes(group)}
                    />
                  </TableHead>
                </TableRow>
                {group.votes.map((vote) => (
                  <VoteRow key={vote.id} vote={vote} busy={busy} />
                ))}
              </TableBody>
            ))}
            {failed.length + waiting.length > 0 && (
              <TableBody>
                {[...failed, ...waiting].map((vote) => (
                  <VoteRow key={vote.id} vote={vote} busy={busy} />
                ))}
              </TableBody>
            )}
          </Table>
        </Section>
      </div>

      {!busy && run.measurementId && <ProbeNote measurementId={run.measurementId} />}
    </div>
  )
}

function Letter({ group }: { group: Group }) {
  return (
    <span
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full font-mono text-[0.6875rem] font-bold",
        STATE_MARK[group.state]
      )}
    >
      {group.letter}
    </span>
  )
}

function GroupHead({ group, state, expected }: { group: Group; state: string; expected: boolean }) {
  const lines = [...(group.alias ? [`alias for ${group.alias}`] : []), ...group.values]
  return (
    <span className="flex items-start gap-2">
      <Letter group={group} />
      <span className="min-w-0 flex-1 space-y-0.5">
        {lines.length === 0 ? (
          <span className="block text-sm font-medium">No such record</span>
        ) : (
          lines.slice(0, 6).map((line) => (
            <span key={line} className="block font-mono text-sm font-medium break-all">
              {line}
            </span>
          ))
        )}
        {lines.length > 6 && (
          <span className="text-muted-foreground block text-xs">and {lines.length - 6} more</span>
        )}
        <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {state}, {group.votes.length} {group.votes.length === 1 ? "answer" : "answers"}
          {expected && <Badge variant="success">Expected value</Badge>}
        </span>
      </span>
    </span>
  )
}

const isAddress = (text: string) => /^[0-9a-f:.]+$/i.test(text) && /[.:]/.test(text)

function ResolverName({ resolver }: { resolver: string }) {
  if (resolver === "private") return "The network's own"
  return isAddress(resolver) ? (
    <Entity value={resolver} />
  ) : (
    <span className="font-mono">{resolver}</span>
  )
}

function VoteRow({ vote, busy }: { vote: Vote; busy: boolean }) {
  return (
    <TableRow>
      <TableCell className="whitespace-normal">
        <span className="font-medium">{vote.label}</span>
        <span className="text-muted-foreground block text-xs">{vote.network}</span>
        {vote.kind === "place" && (
          <span className="text-muted-foreground block text-xs sm:hidden">
            Through{" "}
            {vote.resolver === "private" ? (
              "the network's own resolver"
            ) : (
              <ResolverName resolver={vote.resolver} />
            )}
          </span>
        )}
        {vote.failure && <span className="text-destructive block text-xs">{vote.failure}</span>}
      </TableCell>
      <TableCell
        className={cn(
          "text-xs whitespace-normal max-sm:hidden",
          vote.resolver.includes(":") && "break-all"
        )}
      >
        <ResolverName resolver={vote.resolver} />
      </TableCell>
      <TableCell className="tabular text-right">
        {vote.pending ? (
          <span className="text-muted-foreground">{busy ? "Waiting" : "Stopped"}</span>
        ) : vote.answer?.ttl != null ? (
          ttlText(vote.answer.ttl)
        ) : null}
      </TableCell>
    </TableRow>
  )
}

function Authorities({
  run,
  groups,
  busy,
}: {
  run: Propagation
  groups: readonly Group[]
  busy: boolean
}) {
  const { authorities, checks, zone } = run
  if (authorities.length === 0) {
    return busy ? null : (
      <Section title="The domain's own name servers">
        <p className="text-muted-foreground text-sm">
          {run.complete ? "Could not find or reach them this time." : "Not asked yet."}
        </p>
      </Section>
    )
  }
  const ttl = Math.max(...authorities.map((entry) => entry.answer?.ttl ?? 0))
  return (
    <Section
      title="The domain's own name servers"
      description={
        ttl > 0
          ? `They hand this record out with a TTL of ${ttlText(ttl)}, so after a change old copies can last that long.`
          : undefined
      }
    >
      <Facts
        className="grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]"
        items={[
          ...authorities.map((entry) => ({
            label: `${entry.server}${entry.serial ? `, version ${entry.serial}` : ""}`,
            value: <AuthorityAnswer entry={entry} />,
          })),
          ...checks.map((check) => ({
            label: `${authorities.find((entry) => entry.answer)?.server ?? zone}, asked from ${check.place} to check answer ${groups.find((group) => group.key === check.key)?.letter}`,
            value: <AuthorityAnswer entry={{ answer: check.answer }} />,
          })),
        ]}
      />
    </Section>
  )
}

function AuthorityAnswer({ entry }: { entry: Pick<Authority, "answer" | "failure"> }) {
  if (!entry.answer) {
    return (
      <span className="text-destructive font-normal">
        Could not ask{entry.failure ? `: ${entry.failure}` : ""}
      </span>
    )
  }
  const { alias, values } = entry.answer
  const lines = [...(alias ? [`alias for ${alias}`] : []), ...values]
  if (lines.length === 0) return <>No such record</>
  return (
    <>
      {lines.slice(0, 4).map((line) => (
        <span key={line} className="block font-mono break-all">
          {line}
        </span>
      ))}
      {lines.length > 4 && (
        <span className="text-muted-foreground font-normal">and {lines.length - 4} more</span>
      )}
    </>
  )
}

function toText(run: Propagation, { groups, failed, sentence, notes }: Verdict): string {
  return [
    `${run.query.address ?? run.query.name} ${run.type}`,
    sentence,
    ...notes,
    ...groups.flatMap((group) => [
      "",
      `${group.letter}: ${[group.alias, ...group.values].filter(Boolean).join(", ") || "no such record"}`,
      ...group.votes.map((vote) =>
        [
          vote.label,
          vote.resolver === "private" ? "the network's own" : vote.resolver,
          vote.answer?.ttl == null ? "" : `ttl ${vote.answer.ttl}`,
        ].join("\t")
      ),
    ]),
    ...(failed.length > 0 ? ["", "No answer:"] : []),
    ...failed.map((vote) => `${vote.label}\t${vote.failure ?? ""}`),
  ].join("\n")
}
