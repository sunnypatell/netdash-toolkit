import { EmptyResult } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { TextOutput } from "@/components/tools/cidr-workbench/text-output"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { counted } from "@/lib/cidr-workbench"
import { VLAN_PLATFORMS, type VlanOutput, type VlanPlatform } from "@/lib/vlan/platforms"

interface ConfigProps {
  platform: VlanPlatform
  onPlatform: (id: string) => void
  output: VlanOutput
  // problems listed above that this config still carries or leaves out
  broken: number
  dns: string
  dnsError: string | null
  onDns: (value: string) => void
}

export function Config({
  platform,
  onPlatform,
  output,
  broken,
  dns,
  dnsError,
  onDns,
}: ConfigProps) {
  return (
    <Section title="Configuration">
      <Field label="Platform" className="max-w-xs">
        {(control) => (
          <Select value={platform.id} onValueChange={onPlatform}>
            <SelectTrigger {...control} className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VLAN_PLATFORMS.map(({ id, label }) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>
      {broken > 0 && (
        <p className="border-destructive border-l-2 pl-3 text-sm">
          {counted(broken, "problem")} above {broken === 1 ? "is" : "are"} not solved in this
          config. Fix {broken === 1 ? "it" : "them"} before you paste it.
        </p>
      )}
      {output.ports ? (
        <TextOutput text={output.ports} label={`${platform.label} VLAN and port config`} />
      ) : (
        <EmptyResult>There is nothing to write yet.</EmptyResult>
      )}
      {output.gateways && (
        <div className="space-y-2 pt-2">
          <h3 className="text-sm font-medium">Gateways</h3>
          <p className="text-muted-foreground text-sm">
            For the one device that routes between these VLANs.
          </p>
          <TextOutput text={output.gateways} label="gateway config" />
        </div>
      )}
      {output.dhcp && (
        <div className="space-y-2 pt-2">
          <h3 className="text-sm font-medium">DHCP</h3>
          <Field label="DNS servers to hand out (optional)" error={dnsError} className="max-w-xs">
            {(control) => (
              <Input
                {...control}
                value={dns}
                onChange={(event) => onDns(event.target.value)}
                placeholder="10.0.10.53"
                autoComplete="off"
                spellCheck={false}
                className="h-10 font-mono md:text-sm"
              />
            )}
          </Field>
          <TextOutput text={output.dhcp} label="DHCP config" />
        </div>
      )}
      {output.notes.length > 0 && (
        <ul className="text-muted-foreground max-w-3xl list-disc space-y-1 pl-5 text-sm">
          {output.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </Section>
  )
}
