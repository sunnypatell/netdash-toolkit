import type { ReactNode } from "react"
import {
  Check,
  ChevronRight,
  CircleHelp,
  ExternalLink,
  Info,
  OctagonAlert,
  TriangleAlert,
} from "lucide-react"
import { Entity } from "@/components/net/entity"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  WEIGHT_LABEL,
  WHY_TEXT,
  ZONES,
  heaviest,
  spamhausLink,
  tally,
  type Verdict,
  type Weight,
  type Zone,
} from "@/lib/net/dnsbl"
import { cn } from "@/lib/utils"
import { spamhausAsked } from "./report-text"
import type { Subject } from "./run"

export interface Listing {
  subject: Subject
  zone: Zone
  verdict: Extract<Verdict, { state: "listed" }>
}

const WEIGHT_ORDER: Weight[] = ["high", "medium", "low", "fact"]

export function listingsOf(subject: Subject): Listing[] {
  return subject.checks
    .flatMap(({ zone, verdict }) =>
      verdict?.state === "listed" ? [{ subject, zone, verdict }] : []
    )
    .sort((a, b) => WEIGHT_ORDER.indexOf(a.verdict.weight) - WEIGHT_ORDER.indexOf(b.verdict.weight))
}

const MARK: Record<Weight, { icon: typeof Info; tone: string }> = {
  high: { icon: OctagonAlert, tone: "text-destructive" },
  medium: { icon: TriangleAlert, tone: "text-warning" },
  low: { icon: Info, tone: "text-info" },
  fact: { icon: Info, tone: "text-muted-foreground" },
}

export function OutLink({ href, children }: { href: string; children: string }) {
  const lastWord = children.lastIndexOf(" ") + 1
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
    >
      {children.slice(0, lastWord)}
      <span className="whitespace-nowrap">
        {children.slice(lastWord)}
        <ExternalLink className="mb-0.5 ml-1 inline size-3" aria-hidden="true" />
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

export function ListingItem({ listing, showSubject }: { listing: Listing; showSubject: boolean }) {
  const { subject, zone, verdict } = listing
  const { icon: Icon, tone } = MARK[verdict.weight]
  const { means, why, leave } = { ...zone, ...verdict.about }
  const labels = verdict.labels.filter((label) => !verdict.reason?.includes(label))
  return (
    <li className="flex gap-3 py-4 first:pt-0 last:pb-0">
      <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1.5 text-sm">
        <p className="font-medium">
          {zone.name}{" "}
          <span className={cn("font-normal", tone)}>{WEIGHT_LABEL[verdict.weight]}</span>
        </p>
        {showSubject && (
          <p>
            <Entity value={subject.value} />
            {subject.from && (
              <span className="text-muted-foreground">
                {subject.role === "mail" ? ", mail server " : ", website "}
                {subject.from}
              </span>
            )}
          </p>
        )}
        {labels.length > 0 && <p>{labels.join(". ")}.</p>}
        {verdict.reason && (
          <p className="bg-muted w-fit max-w-full rounded-md px-2 py-1 font-mono text-xs wrap-anywhere">
            <span className="sr-only">The list says: </span>
            {verdict.reason}
          </p>
        )}
        <dl className="max-w-prose space-y-1 text-pretty">
          <Line label="Effect">{means}</Line>
          <Line label="Usual cause">{why}</Line>
          <Line label="Getting off">
            {leave} <OutLink href={zone.link(subject.value)}>{zone.linkLabel}</OutLink>
          </Line>
        </dl>
      </div>
    </li>
  )
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground float-left mr-1.5">{label}:</dt>
      <dd>{children}</dd>
    </div>
  )
}

export function ZoneTable({ subject, busy }: { subject: Subject; busy: boolean }) {
  const spamhaus = ZONES.find((zone) => zone.ownResolver && zone.kind === subject.kind)
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>List</TableHead>
          <TableHead>Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {spamhaus && !spamhausAsked(subject) && (
          <TableRow>
            <TableCell className="whitespace-normal">
              <ListName name={spamhaus.name} covers={spamhaus.covers} />
            </TableCell>
            <TableCell className="w-1/2 whitespace-normal">
              <OutLink href={spamhausLink(subject.value)}>Check on spamhaus.org</OutLink>
            </TableCell>
          </TableRow>
        )}
        {subject.checks.map(({ zone, verdict }) => (
          <TableRow key={zone.zone}>
            <TableCell className="whitespace-normal">
              <ListName name={zone.name} covers={zone.covers} />
            </TableCell>
            <TableCell className="w-1/2 whitespace-normal">
              <Result verdict={verdict} busy={busy} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function ListName({ name, covers }: { name: string; covers: string }) {
  return (
    <>
      <span className="font-medium">{name}</span>
      <span className="text-muted-foreground block text-xs">{covers}</span>
    </>
  )
}

function Result({ verdict, busy }: { verdict: Verdict | null; busy: boolean }) {
  if (!verdict) {
    return <span className="text-muted-foreground">{busy ? "Waiting" : "Not finished"}</span>
  }
  if (verdict.state === "unchecked") {
    return (
      <>
        <span className="flex items-center gap-1.5">
          <CircleHelp className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          Could not check
        </span>
        <span className="text-muted-foreground block pl-5.5 text-xs text-pretty">
          {WHY_TEXT[verdict.why]}
        </span>
      </>
    )
  }
  if (verdict.state === "clean") {
    return (
      <span className="flex items-center gap-1.5">
        <Check className="text-success size-4 shrink-0" aria-hidden="true" />
        Not listed
      </span>
    )
  }
  const { icon: Icon, tone } = MARK[verdict.weight]
  return (
    <span className="flex items-center gap-1.5 font-medium">
      <Icon className={cn("size-4 shrink-0", tone)} aria-hidden="true" />
      Listed
    </span>
  )
}

export function SubjectDetails({
  subject,
  busy,
  open = false,
}: {
  subject: Subject
  busy: boolean
  open?: boolean
}) {
  const { listed, checked, unchecked } = tally(subject.checks.map(({ verdict }) => verdict))
  const waiting = subject.checks.some(({ verdict }) => verdict === null)
  const listings = listingsOf(subject)
  const mark = listed > 0 ? MARK[heaviest(listings.map((one) => one.verdict.weight))] : null
  const Icon = mark?.icon ?? (checked > 0 && !waiting ? Check : CircleHelp)
  return (
    <details open={open} className="group py-1">
      <summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer items-start gap-x-3 rounded-md px-1 py-3 text-sm outline-none focus-visible:ring-2">
        <ChevronRight
          className="text-muted-foreground mt-0.5 size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          aria-hidden="true"
        />
        <Icon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            mark?.tone ?? (checked > 0 && !waiting ? "text-success" : "text-muted-foreground")
          )}
          aria-hidden="true"
        />
        <span className="flex min-w-0 flex-1 flex-wrap gap-x-3">
          <span className="font-mono break-all">{subject.value}</span>
          {subject.role === "mail" && (
            <span className="text-muted-foreground break-all">{subject.from}</span>
          )}
          <span className="max-sm:basis-full sm:ml-auto">
            {waiting
              ? busy
                ? "Checking"
                : "Not finished"
              : checked === 0
                ? "Could not check"
                : listed === 0
                  ? `On none of ${checked} lists`
                  : `On ${listed} of ${checked} lists`}
            {!waiting && checked > 0 && unchecked > 0 && (
              <span className="text-muted-foreground">, {unchecked} not checked</span>
            )}
          </span>
        </span>
      </summary>
      <div className="pt-1 pb-3">
        <ZoneTable subject={subject} busy={busy} />
        <p className="mt-2 px-2 text-sm">
          <Entity value={subject.value} className="font-sans break-words">
            Everything about {subject.value}
          </Entity>
        </p>
      </div>
    </details>
  )
}
