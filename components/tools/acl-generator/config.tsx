"use client"

import { useId } from "react"
import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TextOutput } from "@/components/tools/cidr-workbench/text-output"
import { ProblemList } from "@/components/tools/vlan-manager/problem-list"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { AclKind, Direction } from "@/lib/acl/model"
import {
  ACL_PLATFORMS,
  ifaceError,
  type AclPlatform,
  type PlatformOutput,
} from "@/lib/acl/platforms"
import { counted } from "@/lib/cidr-workbench"

export interface ConfigSettings {
  platform: string
  name: string
  type: AclKind
  dir: Direction
  if: string
}

interface ConfigProps {
  platform: AclPlatform
  settings: ConfigSettings
  onChange: (patch: Partial<ConfigSettings>) => void
  output: PlatformOutput | null
  // what stands between the rules and a config
  blocked: string | null
}

const HOST_DIRECTION: Record<Direction, string> = {
  in: "To this host",
  out: "From this host",
  forward: "Passing through",
}
const PORT_DIRECTION: Record<Direction, string> = {
  in: "Inbound",
  out: "Outbound",
  forward: "Passing through",
}

export function Config({ platform, settings, onChange, output, blocked }: ConfigProps) {
  const leftOutId = useId()
  const directions = platform.directions.includes("forward") ? HOST_DIRECTION : PORT_DIRECTION
  return (
    <Section title="Configuration">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[15rem_minmax(0,1fr)_10rem_minmax(0,1fr)]">
        <Field label="Platform">
          {(control) => (
            <Select
              value={platform.id}
              // an interface name from one vendor is nonsense on the next
              onValueChange={(next) => onChange({ platform: next, if: "" })}
            >
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACL_PLATFORMS.map(({ id, label }) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label="Name" error={platform.nameError(settings.name, settings.type)}>
          {(control) => (
            <Input
              {...control}
              value={settings.name}
              onChange={(event) => onChange({ name: event.target.value })}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        <Field label="Direction">
          {(control) => (
            <Select
              value={settings.dir}
              onValueChange={(next) =>
                onChange({ dir: platform.directions.find((item) => item === next) ?? "in" })
              }
            >
              <SelectTrigger {...control} className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {platform.directions.map((item) => (
                  <SelectItem key={item} value={item}>
                    {directions[item]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label={platform.ifaceLabel} error={ifaceError(settings.if)}>
          {(control) => (
            <Input
              {...control}
              value={settings.if}
              onChange={(event) => onChange({ if: event.target.value })}
              placeholder={platform.iface || "all"}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="h-10 font-mono md:text-sm"
            />
          )}
        </Field>
        {platform.standard && (
          <Field label="ACL type" className="sm:col-span-2 sm:max-w-[31rem] lg:col-span-4">
            {(control) => (
              <Select
                value={settings.type}
                onValueChange={(next) =>
                  onChange({ type: next === "standard" ? "standard" : "extended" })
                }
              >
                <SelectTrigger {...control} className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="extended">
                    Extended: protocol, source, destination and port
                  </SelectItem>
                  <SelectItem value="standard">Standard: source address only</SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
        )}
      </div>

      {blocked !== null || output === null ? (
        <EmptyResult>{blocked ?? "Fix the field marked above to see the config."}</EmptyResult>
      ) : (
        <div className="space-y-4">
          {output.problems.length > 0 && (
            <ProblemList
              id={leftOutId}
              title={`${counted(new Set(output.problems.map(({ number }) => number)).size, "rule")} left out, because ${platform.label} has no exact match`}
              items={output.problems.map((problem) => ({
                where: `Rule ${problem.number}`,
                reason: problem.message,
              }))}
            />
          )}
          {output.text ? (
            <TextOutput text={output.text} label={`${platform.label} config`} />
          ) : (
            <EmptyResult>
              {output.problems.length > 0
                ? "There is no config yet. Change what is listed above first."
                : "There is nothing to write: this platform denies the rest by itself."}
            </EmptyResult>
          )}
          {output.apply && output.text && (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Put it to work</h3>
              <TextOutput text={output.apply} label="commands that apply it" />
            </div>
          )}
          {output.notes.length > 0 && (
            <ul className="text-muted-foreground max-w-3xl list-disc space-y-1 pl-5 text-sm">
              {output.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  )
}
