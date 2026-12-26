import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import {
  downtimeSeconds,
  formatAvailability,
  formatDowntime,
  periodOf,
  serviceChain,
  withSpare,
  type Service,
} from "@/lib/uptime"

const SAMPLE = `DNS 99.99
ISP A 99.5 | ISP B 99.5
Web server 99.9 x2
Database 99.95`

interface ChainSectionProps {
  text: string | null
  onChange: (text: string) => void
  onUse: (percent: number) => void
}

export function ChainSection({ text, onChange, onUse }: ChainSectionProps) {
  const value = text ?? SAMPLE
  const chain = serviceChain(value)
  const spare = withSpare(chain)
  const [problem] = chain.problems
  const month = formatDowntime(downtimeSeconds(chain.percent, periodOf("month").seconds))
  const total = formatAvailability(chain.percent)

  return (
    <Section
      title="Several services together"
      description="A request that needs every service is only up while all of them are. Copies help because one of them is enough."
    >
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[2fr_3fr]">
        <Field
          label="What a request depends on"
          error={
            problem
              ? `Line ${problem.line} could not be read, so it is left out. Write it as "Database 99.95".`
              : null
          }
          hint={
            <>
              One per line, or with commas. <code className="font-mono">x2</code> means two copies;{" "}
              <code className="font-mono">|</code> separates alternatives.
            </>
          }
        >
          {(control) => (
            <Textarea
              {...control}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              rows={6}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="font-mono md:text-sm"
            />
          )}
        </Field>

        {chain.services.length > 0 && (
          <div className="min-w-0 space-y-4">
            <Answer spoken={`Together they reach ${total}, ${month} of downtime a month.`}>
              Together they reach <strong className="tabular">{total}</strong>, {month} of downtime
              a month.
            </Answer>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Service</TableHead>
                  <TableHead>Each</TableHead>
                  <TableHead className="text-right">Reaches</TableHead>
                  <TableHead className="text-right whitespace-normal">Share of downtime</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {chain.services.map((service, index) => (
                  <TableRow key={index}>
                    <TableCell className="whitespace-normal">{service.name}</TableCell>
                    <TableCell className="tabular font-mono">{eachText(service)}</TableCell>
                    <TableCell className="tabular text-right font-mono">
                      {formatAvailability(service.percent)}
                    </TableCell>
                    <TableCell className="tabular text-right font-mono">
                      {(service.share * 100).toFixed(service.share < 0.1 ? 1 : 0)}%
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {spare && (
              <p className="text-sm text-pretty">
                The weakest part is {spare.name}. A second copy that takes over by itself would
                bring the total to {formatAvailability(spare.percent)}.
              </p>
            )}
            <p className="text-muted-foreground text-sm text-pretty">
              This assumes failures are independent and failover is instant. Copies that share
              power, a provider or a config push do worse.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => onUse(chain.percent)}>
              Use {total} above
            </Button>
          </div>
        )}
      </div>
    </Section>
  )
}

function eachText({ copies }: Service): string {
  if (copies.every((percent) => percent === copies[0])) {
    return `${copies[0]}%${copies.length > 1 ? ` x${copies.length}` : ""}`
  }
  return copies.map((percent) => `${percent}%`).join(" | ")
}
