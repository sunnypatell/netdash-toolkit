"use client"

import { Section } from "@/components/net/section"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { describeRule, type PacketVerdict, type parsePacket } from "@/lib/acl/analyse"

interface PacketTestProps {
  text: string
  onText: (text: string) => void
  parsed: ReturnType<typeof parsePacket> | null
  verdict: PacketVerdict | null
  // rows that could not be read, so the walk stepped over them
  skipped: readonly number[]
}

export function PacketTest({ text, onText, parsed, verdict, skipped }: PacketTestProps) {
  const missed = verdict?.trace.filter((step) => !step.matched) ?? []
  const asides = verdict?.asides ?? []
  const jumped = skipped.filter((number) => !verdict?.rule || number < verdict.rule.number)
  return (
    <Section
      title="Test a packet"
      description="The list is read from the top and stops at the first match. A rule left out of the config above does not count."
    >
      <Field
        label="Packet"
        hint="Protocol, source, destination and port. Add the word established to test a reply."
        error={parsed && !parsed.ok ? parsed.error : null}
        className="max-w-xl"
      >
        {(control) => (
          <Input
            {...control}
            value={text}
            onChange={(event) => onText(event.target.value)}
            placeholder="tcp 10.1.2.3 192.0.2.10 443"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="h-10 font-mono md:text-sm"
          />
        )}
      </Field>
      {verdict && (
        <div className="space-y-2">
          <div role="status" className="space-y-2">
            <p className="font-medium text-pretty">
              {verdict.action === null ? (
                `Not decided here, because ${verdict.because}`
              ) : (
                <>
                  <span
                    className={verdict.action === "permit" ? "text-success" : "text-destructive"}
                  >
                    {verdict.action === "permit" ? "Permitted" : "Denied"}
                  </span>{" "}
                  {verdict.because ? (
                    `without reading the rules, because ${verdict.because}`
                  ) : verdict.rule ? (
                    <>
                      by rule {verdict.rule.number}:{" "}
                      <span className="font-mono text-sm break-words">
                        {describeRule(verdict.rule)}
                      </span>
                    </>
                  ) : asides.length > 0 ? (
                    "by the last line."
                  ) : (
                    "by the last line, because no rule matches it."
                  )}
                </>
              )}
            </p>
            {asides.map((aside) => (
              <p key={aside} className="text-warning text-sm">
                {aside}
              </p>
            ))}
          </div>
          {jumped.length > 0 && (
            <p className="text-warning text-sm">
              {jumped.length === 1 ? "Rule" : "Rules"} {jumped.join(", ")} could not be read and{" "}
              {jumped.length === 1 ? "was" : "were"} skipped, so this may change.
            </p>
          )}
          {verdict.assumedSourcePort && (
            <p className="text-muted-foreground text-sm">
              A rule asks for a source port and the packet has none, so 49152 was used.
            </p>
          )}
          {missed.length > 0 && (
            <ol
              tabIndex={0}
              aria-label="Rules that did not match"
              className="text-muted-foreground focus-visible:ring-ring scrollbar-slim max-h-56 space-y-1 overflow-y-auto rounded-sm text-sm outline-none focus-visible:ring-2"
            >
              {missed.map((step) => (
                <li key={step.number} className="break-words">
                  <span className="text-foreground">Rule {step.number}</span> does not match.{" "}
                  {step.reason}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Section>
  )
}
