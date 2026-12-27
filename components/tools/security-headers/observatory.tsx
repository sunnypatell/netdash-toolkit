"use client"

import { RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { SourceNote } from "@/components/net/source-note"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import { scanObservatory, type ObservatoryScan } from "@/lib/net/providers/observatory"
import type { HeaderGrade } from "@/lib/security-header-grade"

// a second opinion, asked for on purpose because mozilla keeps every scan public
export function Observatory({
  host,
  ours,
  at,
}: {
  host: string
  ours: HeaderGrade
  // when the grade above was made, so an old scan never sits under a newer one
  at: number | null
}) {
  const scan = useRun<[string], ObservatoryScan>(
    ({ signal }, name) => scanObservatory(name, signal),
    {
      name: "security-headers/observatory",
      input: [host],
      by: (name) => at && [name, at],
    }
  )
  const { data, busy, error } = scan
  return (
    <Section
      title="Second opinion from MDN"
      description={`Mozilla scans the front page of ${host} from its own server and keeps the result public. It also tests script hashes, cross-origin reads and the preload list.`}
    >
      <div className="space-y-3">
        <div role="status" className="space-y-2 text-sm empty:hidden">
          {data && (
            <p className="text-base">
              MDN Observatory gives {data.grade}, {data.score} points, with {data.passed} of{" "}
              {data.total} tests passed.{" "}
              {data.grade === ours.grade
                ? "The same grade as above."
                : `The grade above is ${ours.grade}.`}
            </p>
          )}
          {data && data.grade !== ours.grade && (
            <p className="text-muted-foreground max-w-prose text-pretty">
              The two can differ when the site answers Mozilla&apos;s scanner in another way, when
              you graded a page other than the front page, because of the tests only it can run, or
              where the grade above follows browsers instead of its rules.
            </p>
          )}
        </div>
        {data && (
          <SourceNote
            source="MDN HTTP Observatory"
            href={data.href}
            at={Date.parse(data.scannedAt)}
          />
        )}
        {error !== null && <RunError error={error} onRetry={() => scan.run(host)} />}
        {error === null && (
          <Button
            type="button"
            variant="outline"
            aria-disabled={busy}
            className="aria-disabled:cursor-default aria-disabled:opacity-40"
            onClick={() => !busy && scan.run(host)}
          >
            {busy ? "Scanning" : data ? "Scan again" : "Scan with MDN Observatory"}
          </Button>
        )}
      </div>
    </Section>
  )
}
