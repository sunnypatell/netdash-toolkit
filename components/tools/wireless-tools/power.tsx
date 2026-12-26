"use client"

import { Facts, Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Examples } from "@/components/ui/examples"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { SIGNAL_GUIDE, dbmToMw, formatWatts, gradeFor, parsePower } from "@/lib/wireless"

const POWER_EXAMPLES = ["-67 dBm", "20 dBm", "100 mW", "4 W"]

const trim = (value: number) => Number(value.toFixed(2))

// nobody receives above zero, so past that the number is a transmitter
const gradeOf = (dbm: number) => (dbm <= -20 ? gradeFor(dbm) : null)

export function powerSentence(dbm: number): string {
  const grade = gradeOf(dbm)
  const watts = `${trim(dbm)} dBm is ${formatWatts(dbm)}.`
  return grade ? `${watts} As a Wi-Fi signal that is ${grade.name.toLowerCase()}.` : watts
}

export function PowerTab({ text, onText }: { text: string; onText: (text: string) => void }) {
  const parsed = parsePower(text)
  const dbm = parsed.ok ? parsed.dbm : null
  const grade = dbm === null ? null : gradeOf(dbm)
  const sentence = dbm === null ? "" : powerSentence(dbm)

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Field
          label="Power or signal level"
          hint="dBm, mW or W. A bare number is dBm."
          error={parsed.ok ? null : parsed.error}
          className="max-w-md"
        >
          {(control) => (
            <Input
              {...control}
              value={text}
              onChange={(event) => onText(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="tabular h-10 md:text-sm"
            />
          )}
        </Field>
        <Examples values={POWER_EXAMPLES} onPick={onText} />
      </div>

      {dbm !== null && (
        <>
          <Answer spoken={sentence}>{sentence}</Answer>
          <Facts
            items={[
              { label: "dBm", value: String(trim(dbm)), mono: true },
              { label: "Watts", value: formatWatts(dbm), mono: true },
              { label: "Milliwatts", value: dbmToMw(dbm).toPrecision(4), mono: true },
              { label: "3 dB more doubles it", value: formatWatts(dbm + 3.0103), mono: true },
            ]}
          />
        </>
      )}

      <Section
        title="Reading a signal level"
        description="What a client sees from its access point. Survey targets vary by a few dB between vendors."
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Signal</TableHead>
              <TableHead>Verdict</TableHead>
              <TableHead>What it carries</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SIGNAL_GUIDE.map((row, index) => (
              <TableRow key={row.name} data-state={row === grade ? "selected" : undefined}>
                <TableCell className="tabular font-mono">
                  {Number.isFinite(row.from)
                    ? `${row.from} dBm${index === 0 ? " and up" : ""}`
                    : `Below ${SIGNAL_GUIDE[index - 1].from} dBm`}
                </TableCell>
                <TableCell className="font-medium">
                  {row.name}
                  {row === grade && <span className="text-muted-foreground"> (yours)</span>}
                </TableCell>
                <TableCell className="min-w-56 whitespace-normal">{row.good}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
    </div>
  )
}
