"use client"

import { useMemo } from "react"
import { ArrowRight } from "lucide-react"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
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
import {
  PLACES,
  POE_SPECS,
  POE_TYPES,
  REACH_TABLE,
  SPEEDS,
  answerCables,
  findCables,
  formatRun,
  opticFor,
  type CableOption,
  type Need,
  type Place,
  type PoeType,
  type Speed,
} from "@/lib/cable-specs"
import { cn } from "@/lib/utils"
import { Pick } from "../wireless-tools/pick"
import { useCable } from "./state"

const PLACE_LABELS: Record<Place, string> = {
  office: "Inside a building",
  rack: "Between racks or in one",
  outside: "Between buildings",
  noisy: "Near motors or power lines",
}

export default function FinderPanel() {
  const { pick, setQuery } = useCable()
  const { need } = pick

  return (
    <div className="space-y-8">
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Pick
          label="Speed"
          value={pick.speed}
          options={SPEEDS.map((speed) => [speed, `${speed} Gbit/s`] as const)}
          onPick={(speed) => void setQuery({ speed })}
        />
        <Field
          label="Distance"
          hint="The whole path, patch cords too. m, ft, km or mi."
          error={
            !need && pick.dist.trim() ? "Enter a distance such as 80 m, 260 ft or 2 km." : null
          }
        >
          {(control) => (
            <Input
              {...control}
              value={pick.dist}
              onChange={(event) => void setQuery({ dist: event.target.value })}
              autoComplete="off"
              spellCheck={false}
              className="tabular h-10 md:text-sm"
            />
          )}
        </Field>
        <Pick
          label="Where it runs"
          value={pick.place}
          options={PLACES.map((place) => [place, PLACE_LABELS[place]] as const)}
          onPick={(place) => void setQuery({ place })}
        />
        <Pick<PoeType | "none">
          label="Power over the cable"
          value={pick.poe ?? "none"}
          options={[
            ["none", "Not needed"],
            ...POE_TYPES.map(
              (type) =>
                [type, `${POE_SPECS[type].name} (${POE_SPECS[type].device} W device)`] as const
            ),
          ]}
          onPick={(poe) => void setQuery({ poe: poe === "none" ? null : poe })}
        />
      </div>

      {need && <Found need={need} />}

      <Section
        title="Longest reach by cable and speed"
        description="The longest run a standard allows, in metres. Optics decide the fibre distances, so a longer reach costs more at both ends, and past 30 km the fibre has to lose less than usual."
      >
        <ReachMatrix speed={pick.speed} />
      </Section>
    </div>
  )
}

function Found({ need }: { need: Need }) {
  const { setQuery } = useCable()
  const options = useMemo(() => findCables(need), [need])
  const answer = answerCables(need, options)
  const usable = options.filter((option) => option.verdict !== "no")
  const rest = options.filter((option) => option.verdict === "no")
  const { pick } = answer

  const openDetail = (option: CableOption) => {
    const run = (metres: number) =>
      need.imperial ? `${Math.round(metres / 0.3048)} ft` : `${Number(metres.toFixed(1))} m`
    if (option.kind === "copper") {
      const cords = need.metres > 20 ? 10 : 0
      void setQuery({
        tab: "copper",
        category: option.id as "cat6a",
        permanentLink: run(need.metres - cords),
        patchCord: run(cords),
        awg: null,
      })
    } else {
      void setQuery({
        tab: "fiber",
        port: option.port,
        grade: option.grade,
        length: run(need.metres),
        lengthUnit: null,
      })
    }
  }

  // a vendor design has no published loss limit to work against
  const canOpen =
    pick !== null &&
    (opticFor(pick.port) !== null || (pick.kind === "copper" && pick.verdict === "works"))

  return (
    <>
      <div className="space-y-3">
        <Answer spoken={`${answer.sentence} ${answer.next}`}>{answer.sentence}</Answer>
        {answer.next && (
          <p className="text-muted-foreground max-w-prose text-sm text-pretty">{answer.next}</p>
        )}
        {canOpen && (
          <Button type="button" variant="outline" onClick={() => openDetail(pick)}>
            {pick.kind === "copper" ? "Check this channel in detail" : "Work out the loss"}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>

      {usable.length > 0 && (
        <Section title="What works" aside={`${usable.length} of ${options.length}`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cable</TableHead>
                <TableHead>Port or optic</TableHead>
                <TableHead className="text-right">Reach</TableHead>
                <TableHead className="text-right">To spare</TableHead>
                <TableHead>Verdict</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usable.map((option) => (
                <TableRow key={option.id}>
                  <TableCell className="font-medium">{option.cable}</TableCell>
                  <TableCell className="font-mono">{option.port}</TableCell>
                  <TableCell className="tabular text-right font-mono">
                    {formatRun(option.reach, need.imperial)}
                  </TableCell>
                  <TableCell className="tabular text-right font-mono">
                    {formatRun(option.spare, need.imperial)}
                  </TableCell>
                  <TableCell className="min-w-64 whitespace-normal">
                    <span
                      className={cn(
                        "font-medium",
                        option.verdict === "works" ? "text-success" : "text-warning"
                      )}
                    >
                      {option.verdict === "works" ? "Works." : "Check first."}
                    </span>{" "}
                    {option.note}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}

      {rest.length > 0 && (
        <Section title="What does not">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cable</TableHead>
                <TableHead>Port or optic</TableHead>
                <TableHead>Why not</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rest.map((option) => (
                <TableRow key={option.id}>
                  <TableCell>{option.cable}</TableCell>
                  <TableCell className="font-mono">{option.port}</TableCell>
                  <TableCell className="min-w-48 whitespace-normal">{option.note}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
    </>
  )
}

function ReachMatrix({ speed: chosen }: { speed: Speed }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Cable</TableHead>
          {SPEEDS.map((speed) => (
            <TableHead
              key={speed}
              aria-current={speed === chosen ? "true" : undefined}
              className={cn(
                "tabular text-right",
                speed === chosen && "bg-muted text-foreground font-semibold"
              )}
            >
              {speed} G
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {REACH_TABLE.map((row) => (
          <TableRow key={row.cable}>
            <TableCell>
              <span className="font-medium">{row.cable}</span>{" "}
              <span className="text-muted-foreground text-xs">{row.detail}</span>
            </TableCell>
            {SPEEDS.map((speed) => {
              const metres = row.reach[speed]
              return (
                <TableCell
                  key={speed}
                  className={cn(
                    "tabular text-right font-mono",
                    speed === chosen && "bg-muted font-semibold"
                  )}
                >
                  {metres === undefined ? (
                    <span className="sr-only">no</span>
                  ) : (
                    metres.toLocaleString("en-US")
                  )}
                </TableCell>
              )
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
