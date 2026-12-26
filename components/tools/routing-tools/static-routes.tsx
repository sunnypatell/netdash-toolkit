"use client"

import { FindingList } from "@/components/net/findings"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { ListBox } from "@/components/tools/vlan-manager/list-box"
import { Answer } from "@/components/ui/answer"
import { planStatic } from "@/lib/routing/plan"
import { STATIC_PLATFORMS } from "@/lib/routing/static-platforms"
import { Choice, ConfigResult, type PanelProps } from "./controls"

export function StaticRoutesPanel({ values, onChange, unlinked }: PanelProps) {
  const plan = planStatic(values)
  const { platform, routes, output, findings, sentence } = plan
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <ListBox
          label="Routes"
          hint={
            <>
              One per line:{" "}
              <span className="font-mono">10.20.0.0/16 via 10.0.0.2 distance 200</span>, with{" "}
              <span className="font-mono">dev Gi0/1</span>,{" "}
              <span className="font-mono">track 10</span>,{" "}
              <span className="font-mono">vrf BLUE</span> or a # name after it. Or paste the routes
              of another router to convert them.
            </>
          }
          value={plan.text}
          placeholder="10.20.0.0/16 via 10.0.0.2"
          problems={plan.problems}
          onChange={(next) => onChange({ routes: next })}
        />
        {unlinked}
      </div>
      {routes.length === 0 ? (
        <EmptyResult>
          Write a route, such as 0.0.0.0/0 via 192.0.2.1, and the config appears here.
        </EmptyResult>
      ) : (
        <>
          <div className="space-y-3">
            <Answer spoken={sentence}>{sentence}</Answer>
            {findings.length > 0 && <FindingList findings={findings} />}
          </div>
          <Section title="Configuration">
            <Choice
              label="Platform"
              value={platform.id}
              options={STATIC_PLATFORMS}
              onChange={(id) => onChange({ platform: id })}
              className="max-w-xs"
            />
            <ConfigResult
              text={output.text}
              label={platform.label}
              blocked={null}
              problems={output.problems}
              notes={output.notes}
            />
          </Section>
        </>
      )}
    </div>
  )
}
