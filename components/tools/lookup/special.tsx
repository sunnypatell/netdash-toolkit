import { AppLink } from "@/components/app-link"
import { Entity } from "@/components/net/entity"
import { Facts, Section } from "@/components/net/section"
import { Verdict } from "./parts"
import type { SpecialSpace } from "./request"

export function SpecialReport({ text, space }: { text: string; space: SpecialSpace }) {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Verdict pieces={[{ strong: text }, ` is ${space.says}. ${space.why}`]} />
        <p className="text-muted-foreground max-w-prose text-sm text-pretty">
          Nothing was sent to any outside service.
        </p>
      </div>
      {(space.range || space.embedded) && (
        <Section title="What it is">
          <Facts
            className="grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))]"
            items={[
              ...(space.embedded
                ? [{ label: "IPv4 address inside", value: <Entity value={space.embedded} /> }]
                : []),
              ...(space.range
                ? [
                    { label: "Reserved block", value: space.range, mono: true },
                    { label: "Registry name", value: space.registryName },
                    { label: "Defined in", value: space.rfc },
                    { label: "Used for", value: space.use },
                  ]
                : []),
            ]}
          />
        </Section>
      )}
      {/[.:]/.test(text) && (
        <p className="text-sm">
          <AppLink
            href={`/tools/subnet-calculator/?q=${encodeURIComponent(text)}`}
            className="text-link inline-flex min-h-6 items-center underline-offset-4 hover:underline"
          >
            Open it in the subnet calculator
          </AppLink>
        </p>
      )}
    </div>
  )
}
