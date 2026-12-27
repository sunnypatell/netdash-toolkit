"use client"

import { useEffect, useMemo, useState } from "react"
import { parseAsString, useQueryStates } from "nuqs"
import { Monitor } from "lucide-react"
import { Entity } from "@/components/net/entity"
import { FindingList } from "@/components/net/findings"
import { Facts, Section } from "@/components/net/section"
import { CommandBlock } from "@/components/tools/shared/command-block"
import { TextSource, type SourceText } from "@/components/tools/shared/text-source"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { ExportMenu, csvFormat, jsonFormat } from "@/components/ui/export-menu"
import { SaveReport } from "@/components/ui/save-report"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { ToolHeader } from "@/components/ui/tool-header"
import { toCsv } from "@/lib/csv"
import { botClaim, type BotClaim } from "@/lib/ua-bots"
import {
  automatedShare,
  hintRows,
  readUaInput,
  shortVersion,
  summarizeUa,
  userAgentIn,
  type UaCount,
  type UaInput,
} from "@/lib/ua-input"
import { APP_NOTE, deviceLabel, parseUa, readClientHints, type UaClientHints } from "@/lib/ua-parse"

const EXAMPLES = [
  {
    label: "Safari on an iPhone",
    text: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  },
  {
    label: "Googlebot",
    text: "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.6422.76 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  },
  {
    label: "Request headers",
    text: `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36
Sec-CH-UA: "Chromium";v="140", "Not=A?Brand";v="24", "Google Chrome";v="140"
Sec-CH-UA-Mobile: ?0
Sec-CH-UA-Platform: "Windows"
Sec-CH-UA-Platform-Version: "19.0.0"`,
  },
  {
    label: "Log lines",
    text: `192.0.2.10 - - [05/Jan/2026:09:00:12 +0000] "GET / HTTP/1.1" 200 5124 "-" "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
198.51.100.7 - - [05/Jan/2026:09:00:15 +0000] "GET /robots.txt HTTP/1.1" 200 68 "-" "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot"
198.51.100.7 - - [05/Jan/2026:09:00:16 +0000] "GET /docs HTTP/1.1" 200 9120 "-" "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot"
203.0.113.9 - - [05/Jan/2026:09:00:21 +0000] "GET /.env HTTP/1.1" 404 312 "-" "curl/8.5.0"`,
  },
]
const ROWS = 25
const MAX_LINKED = 600

export function UserAgentParser() {
  const [query, setQuery] = useQueryStates(
    { ua: parseAsString.withDefault("") },
    { history: "replace" }
  )
  // log lines and headers can hold addresses and cookies, so only a bare user agent goes in the link
  const [held, setHeld] = useState<SourceText | null>(null)
  const [own, setOwn] = useState<{ ua: string; hints: UaClientHints | null } | null>(null)
  // a link opened after the paste is the newer of the two
  const source = (query.ua === "" ? held : null) ?? { text: query.ua }
  const live = source.text.trim() === ""

  useEffect(() => {
    let current = true
    void readClientHints().then((hints) => {
      if (current) setOwn({ ua: navigator.userAgent, hints })
    })
    return () => {
      current = false
    }
  }, [])

  const change = (value: SourceText) => {
    const bare = value.text.trim()
    const linked =
      bare === "" ||
      (bare.length <= MAX_LINKED && !bare.includes("\n") && userAgentIn(bare) === bare)
    setHeld(linked ? null : value)
    void setQuery({ ua: linked ? value.text : null })
  }

  const input = useMemo(() => readUaInput(source.text), [source.text])
  const rows = useMemo(() => input.agents.map(rowOf), [input])
  const single = !live && input.agents.length === 1 ? input.agents[0] : null
  const only = live ? own : single && { ...single, hints: input.hints }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={Monitor}
        title="User Agent Parser"
        description="Read the browser, system or crawler out of a user agent, a request's headers or whole log files"
        actions={
          rows.length > 1 && (
            <>
              <ExportMenu
                name="user-agents"
                formats={[csvFormat(() => rowsToCsv(rows, input.unit)), jsonFormat(() => rows)]}
              />
              <SaveReport
                name={source.name ?? `${rows.length.toLocaleString("en-US")} user agents`}
                summary={Object.values(manyAnswer(rows, input.unit)).join("")}
                table={() => rowsToCsv(rows, input.unit)}
              />
            </>
          )
        }
      />

      <TextSource
        label="User agent, request headers or log lines"
        value={source}
        onChange={change}
        placeholder="Leave empty to see what this browser sends"
        binaryHelp="Export the log as text first."
        accept=".log,.txt,.json,.jsonl,.csv"
        examples={EXAMPLES}
        error={
          !live && input.agents.length === 0
            ? "There is no user agent in this text. Paste one that starts like Mozilla/5.0 or curl/8.5.0, or log lines that include it."
            : null
        }
      />

      {single && single.ua !== source.text.trim() && (
        <div className="space-y-2">
          <Whole ua={single.ua} />
          {single.count > 1 && (
            <p className="text-sm">
              The same user agent is {input.unit === "line" ? "on" : "in"}{" "}
              {single.count.toLocaleString("en-US")} {UNITS[input.unit]}.
            </p>
          )}
          <Skipped count={input.skipped} unit={input.unit} />
        </div>
      )}
      {only && <Report ua={only.ua} hints={only.hints} live={live} />}
      {!live && rows.length > 1 && <Many rows={rows} skipped={input.skipped} unit={input.unit} />}
    </div>
  )
}

type Unit = UaInput["unit"]

const UNITS: Record<Unit, string> = { line: "lines", entry: "entries" }
const COUNTED: Record<Unit, string> = { line: "Lines", entry: "Entries" }

interface UaRow extends UaCount {
  name: string
  version: string
  system: string
  device: string
  bot: boolean
}

function rowOf({ ua, count }: UaCount): UaRow {
  const report = parseUa(ua)
  const { name, version } = botClaim(ua, report) ?? report.browser
  return {
    ua,
    count,
    name,
    version,
    system: report.os.name === "Unknown" ? "" : `${report.os.name} ${report.os.version}`.trim(),
    device: deviceLabel(report),
    bot: report.isBot,
  }
}

const rowsToCsv = (rows: readonly UaRow[], unit: Unit) =>
  toCsv(
    [COUNTED[unit], "Name", "Version", "System", "Device", "User agent"],
    rows.map((row) => [row.count, row.name, row.version, row.system, row.device, row.ua])
  )

function manyAnswer(rows: readonly UaRow[], unit: Unit): { lead: string; rest: string } {
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  const bots = rows.reduce((sum, row) => sum + (row.bot ? row.count : 0), 0)
  return {
    lead: `${rows.length.toLocaleString("en-US")} user agents in ${total.toLocaleString("en-US")} ${UNITS[unit]}`,
    rest: `, and ${automatedShare(bots, total)} of the ${UNITS[unit]} name an automated client${bots === total ? "" : " this tool knows"}`,
  }
}

function Report({ ua, hints, live }: { ua: string; hints: UaClientHints | null; live: boolean }) {
  const report = useMemo(() => parseUa(ua, hints ?? undefined), [ua, hints])
  const claim = botClaim(ua, report)
  const { lead: found, rest } = summarizeUa(ua, hints)
  const lead = live && claim ? found.replace("Claims", "claims") : found
  const intro = live ? `This browser ${claim ? "" : "is "}` : ""
  const browser = claim ? disguise(ua) : report.browser
  const kind = report.notes.includes(APP_NOTE) ? "Program" : "Browser"
  const facts = [
    { label: claim ? "Dressed as" : kind, ...browser },
    // a crawler that names no browser gives no sign of an engine either
    { label: "Engine", ...(!claim || BROWSER.test(ua) ? report.engine : browser) },
    { label: "System", ...report.os },
    {
      label: "Device",
      name: claim || report.device.type === "unknown" ? "Unknown" : deviceLabel(report),
      version: "",
    },
    {
      label: "Model",
      name: report.device.model || "Unknown",
      version: "",
      before: report.device.vendor,
    },
  ]
    .filter((fact) => fact.name !== "Unknown")
    .map(({ label, name, version, ...more }) => ({
      label,
      value: ["before" in more ? more.before : "", name, version].filter(Boolean).join(" "),
    }))
  const notes = [report.precisionNote, ...report.notes].filter((note) => note !== null)

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="space-y-1">
          <Answer spoken={`${intro}${lead}${rest}`}>
            {intro}
            <strong>{lead}</strong>
            {rest}
          </Answer>
          {!live && !claim && (
            <p className="text-muted-foreground text-sm">
              Any program can send any user agent, so take this as a claim.
            </p>
          )}
        </div>
        <Facts items={facts} />
        {live && <Whole ua={ua} />}
      </div>

      {claim && !live && <Check claim={claim} />}

      {notes.length > 0 && (
        <Section title="Worth knowing">
          <FindingList
            findings={notes.map((note, i) => ({ id: String(i), severity: "info", title: note }))}
          />
        </Section>
      )}

      {hints ? (
        <Hints hints={hints} />
      ) : (
        live && (
          <Section title="Client hints">
            <p className="text-sm">
              This browser sends none. Only browsers built on Chromium do, and only over HTTPS.
            </p>
          </Section>
        )
      )}
    </div>
  )
}

function Skipped({ count, unit }: { count: number; unit: Unit }) {
  if (count === 0) return null
  return (
    <p className="text-muted-foreground text-sm">
      {count.toLocaleString("en-US")} {count === 1 ? `${unit} has` : `${UNITS[unit]} have`} no user
      agent that this tool can find.
    </p>
  )
}

function Whole({ ua }: { ua: string }) {
  return (
    <div className="bg-muted flex items-start gap-2 rounded-md py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 py-1.5 font-mono text-xs leading-relaxed break-words">
        {ua}
      </code>
      <CopyButton value={ua} label="user agent" />
    </div>
  )
}

const BROWSER = /(?:Chrome|Version|Firefox)\/\d/

// the browser a crawler renders pages with, when it carries one
function disguise(ua: string) {
  const match = /\b(Chrome|Version|Firefox)\/([\d.]+)/.exec(ua)
  return match
    ? { name: match[1] === "Version" ? "Safari" : match[1], version: match[2] }
    : { name: "Unknown", version: "" }
}

function Check({ claim }: { claim: BotClaim }) {
  const { check, name, operator } = claim
  if (!operator)
    return (
      <p className="max-w-3xl text-sm">
        Anyone can run it, or copy its name. The address in your log says more about who was there.
      </p>
    )
  return (
    <Section title={`Is it really ${name}?`}>
      <div className="max-w-3xl space-y-3 text-sm">
        <p>Any program can send this name. Check the address it came from.</p>
        {!check && <p>{operator} publishes no list of addresses that this tool knows of.</p>}
        {check && "domains" in check && (
          <>
            <p>
              Look up the name of the address. It has to end in{" "}
              <strong className="font-medium">{check.domains.join(" or ")}</strong>, and that name
              has to lead back to the same address.
            </p>
            <CommandBlock
              text={"nslookup ADDRESS\nnslookup NAME-FROM-THE-FIRST-ANSWER"}
              label="commands to check the address"
            />
          </>
        )}
        {check && "list" in check && (
          <>
            <p>{operator} publishes its addresses. The one in your log has to be in this list.</p>
            <CommandBlock text={check.list} label="address list" />
          </>
        )}
        {check && "asn" in check && (
          <p>
            Look the address up. It has to be announced by {operator}, which is{" "}
            <Entity value={check.asn} />.
          </p>
        )}
      </div>
    </Section>
  )
}

function Hints({ hints }: { hints: UaClientHints }) {
  return (
    <Section
      title="Client hints"
      description="Separate headers that Chromium browsers send over HTTPS. They carry what the user agent no longer does."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Header</TableHead>
            <TableHead scope="col">Value</TableHead>
            <TableHead scope="col">Meaning</TableHead>
            <TableHead scope="col">Sent</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {hintRows(hints).map((row) => (
            <TableRow key={row.header}>
              <TableCell className="align-top font-mono text-xs">{row.header}</TableCell>
              <TableCell className="min-w-44 align-top font-mono text-xs break-words whitespace-normal">
                {row.value}
              </TableCell>
              <TableCell className="min-w-56 align-top whitespace-normal">{row.says}</TableCell>
              <TableCell className="text-muted-foreground align-top">
                {row.always ? "Always" : "If asked for"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Many({ rows, skipped, unit }: { rows: UaRow[]; skipped: number; unit: Unit }) {
  const [all, setAll] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const { lead, rest } = manyAnswer(rows, unit)
  const shown = rows.find((row) => row.ua === picked)

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <Answer spoken={lead + rest}>
          <strong>{lead}</strong>
          {rest}
        </Answer>
        <Skipped count={skipped} unit={unit} />
      </div>
      <Section title="User agents" description="Choose a name to see all it says.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="text-right">
                {COUNTED[unit]}
              </TableHead>
              <TableHead scope="col">Claims to be</TableHead>
              <TableHead scope="col">System</TableHead>
              <TableHead scope="col">Device</TableHead>
              <TableHead scope="col">User agent</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, all ? undefined : ROWS).map((row) => (
              <TableRow key={row.ua}>
                <TableCell className="tabular text-right">
                  {row.count.toLocaleString("en-US")}
                </TableCell>
                <TableCell>
                  <button
                    type="button"
                    className="text-link focus-visible:ring-ring min-h-6 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                    onClick={() => setPicked(row.ua)}
                  >
                    {`${row.name} ${shortVersion(row.version)}`.trim()}
                  </button>
                </TableCell>
                <TableCell>{row.system}</TableCell>
                <TableCell>{row.device}</TableCell>
                <TableCell className="text-muted-foreground max-w-96 truncate font-mono text-xs">
                  {row.ua}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length > ROWS && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAll(!all)}>
            {all ? `Show the first ${ROWS}` : `Show all ${rows.length}`}
          </Button>
        )}
      </Section>
      {shown && (
        <div className="space-y-4 border-t pt-6">
          <Whole ua={shown.ua} />
          <Report ua={shown.ua} hints={null} live={false} />
        </div>
      )}
    </div>
  )
}
