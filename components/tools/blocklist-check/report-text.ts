import { WHY_TEXT, spamhausLink, tally } from "@/lib/net/dnsbl"
import type { Report, Role, Subject } from "./run"

const ROLE: Record<Role, string> = {
  input: "address",
  name: "domain name",
  web: "website",
  mail: "mail server",
}

const RESULT = { listed: "listed", clean: "not listed", unchecked: "could not check" }

// spamhaus left out without a word would read as a clean bill of health
export const spamhausAsked = (subject: Subject): boolean =>
  subject.checks.some(({ zone }) => zone.ownResolver)

function lists(subject: Subject) {
  const asked = subject.checks.map(({ zone, verdict }) => ({
    list: zone.name,
    zone: zone.zone,
    result: verdict ? RESULT[verdict.state] : "not finished",
    codes: verdict?.state === "listed" ? verdict.codes : [],
    detail:
      verdict?.state === "listed"
        ? [...verdict.labels, verdict.reason].filter(Boolean).join("; ")
        : verdict?.state === "unchecked"
          ? WHY_TEXT[verdict.why]
          : "",
  }))
  return spamhausAsked(subject)
    ? asked
    : [
        ...asked,
        {
          list: "Spamhaus",
          zone: "",
          result: "not asked",
          codes: [],
          detail: `Check it on ${spamhausLink(subject.value)}`,
        },
      ]
}

export function reportRows(report: Report): string[][] {
  return report.subjects.flatMap((subject) =>
    lists(subject).map((one) => [
      subject.value,
      ROLE[subject.role],
      one.list,
      one.zone,
      one.result,
      one.codes.join(" "),
      one.detail,
    ])
  )
}

export function reportJson(report: Report) {
  const { input, reverse, notes, sightings } = report
  return {
    input,
    reverse,
    subjects: report.subjects.map((subject) => ({
      value: subject.value,
      usedAs: ROLE[subject.role],
      from: subject.from,
      lists: lists(subject),
    })),
    sightings,
    notes,
  }
}

export function reportText(report: Report): string {
  const lines = report.subjects.flatMap((subject) => {
    const { listed, checked } = tally(subject.checks.map(({ verdict }) => verdict))
    const from = subject.from ? `, ${subject.from}` : ""
    const without = (result: string) => {
      const names = lists(subject).filter((one) => one.result === result)
      return names.length > 0 ? [`  ${result}: ${names.map((one) => one.list).join(", ")}`] : []
    }
    return [
      `${subject.value} (${ROLE[subject.role]}${from}): on ${listed} of ${checked} lists that could be checked`,
      ...subject.checks.flatMap(({ zone, verdict }) =>
        verdict?.state === "listed"
          ? [
              `  listed on ${zone.name} (${zone.zone})${verdict.reason ? `: ${verdict.reason}` : ""}`,
            ]
          : []
      ),
      ...without("could not check"),
      ...without("not finished"),
      ...without("not asked"),
    ]
  })
  return [
    `Blocklist check of ${report.input}`,
    ...lines,
    ...report.sightings.map((one) => `${one.source}: ${one.text}`),
    ...report.notes,
  ].join("\n")
}
