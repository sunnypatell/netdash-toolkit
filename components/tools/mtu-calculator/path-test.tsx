"use client"

import { useState } from "react"
import { RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TargetForm } from "@/components/net/target-form"
import { useRun } from "@/components/net/use-run"
import { CommandBlock } from "@/components/tools/shared/command-block"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useIsElectron } from "@/components/use-is-electron"
import { runDesktop } from "@/lib/desktop"
import { ICMP_HEADER, IP_HEADER, pingCommands } from "@/lib/mtu"
import { parseHost, targetText } from "@/lib/net/target"

const EXAMPLE_HOST = "example.com"
const BAD_HOST = "Enter a host name or an IP address, such as example.com."

interface PathMtu {
  ip: string | null
  mtu: number | null
  // the sizes tried so far, newest last
  tried: { size: number; fits: boolean }[]
}

interface PathTestProps {
  host: string
  onHostChange: (host: string) => void
  mtu: number
  onUse: (mtu: number) => void
}

export function PathTest({ host, onHostChange, mtu, onUse }: PathTestProps) {
  const desktop = useIsElectron()
  const target = parseHost(host || EXAMPLE_HOST)
  const version = target?.kind === "ip" && target.version === 6 ? "v6" : "v4"
  const headers = IP_HEADER[version] + ICMP_HEADER

  return (
    <Section
      title="Find the real MTU of a path"
      description={
        desktop
          ? "Sends pings that may not be fragmented and narrows down the largest one that gets through."
          : "Browsers cannot send pings of a chosen size, so run one of these yourself."
      }
    >
      <div className="max-w-4xl space-y-4">
        {desktop ? (
          <DesktopTest host={host} onHostChange={onHostChange} onUse={onUse} />
        ) : (
          <Field label="Host at the far end" error={target ? null : BAD_HOST} className="max-w-md">
            {(control) => (
              <Input
                {...control}
                value={host}
                onChange={(event) => onHostChange(event.target.value)}
                placeholder={EXAMPLE_HOST}
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                inputMode="url"
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
        )}
        {target && (
          <>
            <ul className="space-y-3">
              {pingCommands(targetText(target), mtu, version).map(({ os, command, tooBig }) => (
                <li key={os} className="space-y-1">
                  <p className="text-sm">
                    <span className="font-medium">{os}</span>{" "}
                    <span className="text-muted-foreground">Too big shows as: {tooBig}</span>
                  </p>
                  <CommandBlock text={command} label={`${os} command`} />
                </li>
              ))}
            </ul>
            {version === "v6" && (
              <p className="text-muted-foreground text-sm text-pretty">
                Windows is not listed: its ping cannot forbid splitting on IPv6, so a reply there
                proves nothing.
              </p>
            )}
            <p className="text-muted-foreground text-sm text-pretty">
              A reply means {mtu}-byte packets fit. If none comes, lower the size until one does,
              then add {headers} for the headers: that is the path MTU. A host that never answers
              ping tells you nothing, so try a small size first.
            </p>
          </>
        )}
      </div>
    </Section>
  )
}

function DesktopTest({
  host,
  onHostChange,
  onUse,
}: Pick<PathTestProps, "host" | "onHostChange" | "onUse">) {
  const [invalid, setInvalid] = useState<string | null>(null)
  const asIs = parseHost(host)
  const test = useRun<[string], PathMtu>(
    async ({ signal, update }, name) => {
      const tried: PathMtu["tried"] = []
      const { ip, mtu } = await runDesktop(
        "mtu",
        { host: name },
        {
          signal,
          onEvent: (event) => {
            tried.push(event)
            update({ ip: null, mtu: null, tried: [...tried] })
          },
        }
      )
      return { ip, mtu, tried }
    },
    {
      name: "mtu-calculator/path",
      input: asIs && [targetText(asIs)],
      worth: ({ mtu }) => mtu !== null,
    }
  )

  const start = (value: string) => {
    const target = parseHost(value)
    if (!target) return setInvalid(BAD_HOST)
    setInvalid(null)
    test.run(targetText(target))
  }

  const { data, busy } = test
  const last = data?.tried.at(-1)

  return (
    <div className="space-y-4">
      <TargetForm
        label="Host at the far end"
        value={host}
        onChange={(value) => {
          onHostChange(value)
          setInvalid(null)
        }}
        onRun={start}
        onStop={test.stop}
        busy={busy}
        runLabel="Test path"
        placeholder={EXAMPLE_HOST}
        error={invalid}
        examples={[EXAMPLE_HOST, "1.1.1.1"]}
      />
      {test.error !== null && <RunError error={test.error} onRetry={() => start(host)} />}
      <div aria-live="polite" aria-busy={busy}>
        {busy && (
          <p className="text-muted-foreground text-sm">
            {last ? `${last.size} bytes ${last.fits ? "got through" : "did not fit"}` : "Testing"}
          </p>
        )}
        {data?.mtu && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-lg">
              The path to {data.ip} carries packets of{" "}
              <strong className="tabular">{data.mtu}</strong> bytes.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => onUse(data.mtu!)}>
              Use as link MTU
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
