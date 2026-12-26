import { cleanup, render, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { settled } from "./settle"

// 3.3.1 and 3.3.3: the static suite proves the source, this proves it reaches the accessibility tree

function Providers({ search }: { search?: string }) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <NuqsTestingAdapter searchParams={search ?? ""}>
        <AuthProvider>
          <ProjectProvider>{children}</ProjectProvider>
        </AuthProvider>
      </NuqsTestingAdapter>
    )
  }
}

interface Case {
  slug: string
  load: () => Promise<() => React.JSX.Element>
  // seeded into the url, or typed in: nuqs does not write query state back
  search?: string
  type?: { label: RegExp; value: string }
  // how to find the field that should be marked invalid
  field: { id: string } | { label: RegExp }
  // what the description must say, so a resolved but empty element cannot satisfy it
  says: RegExp
}

const CASES: Case[] = [
  {
    slug: "cron-parser",
    load: async () => (await import("@/components/tools/cron-parser")).CronParser,
    search: "?cron=not+a+cron+expression",
    field: { label: /^Cron expression$/ },
    says: /field|macro|expression/i,
  },
  {
    slug: "timestamp-converter",
    load: async () => (await import("@/components/tools/timestamp-converter")).TimestampConverter,
    search: "?ts=zzzz",
    field: { label: /^Time, date or ID$/ },
    says: /\w{4,}/,
  },
  {
    slug: "color-converter",
    load: async () => (await import("@/components/tools/color-converter")).ColorConverter,
    search: "?c=notacolour",
    field: { label: /^Color$/ },
    says: /\w{4,}/,
  },
  {
    slug: "color-converter background",
    load: async () => (await import("@/components/tools/color-converter")).ColorConverter,
    search: "?bg=notacolour",
    field: { label: /^Background$/ },
    says: /this background is not a color/i,
  },
  {
    slug: "mac-formatter",
    load: async () => (await import("@/components/tools/mac-formatter")).MACFormatter,
    search: "?mac=zzz",
    field: { label: /^MAC addresses$/ },
    says: /12 hex digits/i,
  },
  {
    slug: "subnet-mask-converter",
    load: async () =>
      (await import("@/components/tools/subnet-mask-converter")).SubnetMaskConverter,
    search: "?mask=999.999.999.999",
    field: { label: /^Subnet mask$/ },
    says: /999 is above 255/i,
  },
  {
    slug: "vlsm-planner",
    load: async () => (await import("@/components/tools/vlsm-planner")).VLSMPlanner,
    search: "?network=192.168.0.0&prefix=2e1",
    field: { label: /^Parent network$/ },
    says: /prefix length must be a whole number from 0 to 32/i,
  },
  {
    slug: "cidr-workbench",
    load: async () => (await import("@/components/tools/cidr-workbench")).CIDRWorkbench,
    search: "?a=10.0.0.300/24",
    field: { label: /^Your list$/ },
    says: /300 is above 255/i,
  },
  {
    slug: "uptime-calculator",
    load: async () => (await import("@/components/tools/uptime-calculator")).UptimeCalculator,
    search: "?uptime=500",
    field: { label: /^Availability or allowed downtime$/ },
    says: /between 0 and 100/i,
  },
  {
    slug: "ip-converter",
    load: async () => (await import("@/components/tools/ip-converter")).IPConverter,
    search: "?value=notanip",
    field: { label: /^IP address or list$/ },
    says: /not a valid/i,
  },
  {
    slug: "ip-enumerator",
    load: async () => (await import("@/components/tools/ip-enumerator")).IPEnumerator,
    search: "?cidr=notacidr",
    field: { label: /^Prefix, range or wildcard$/ },
    says: /\w{4,}/,
  },
  {
    slug: "data-unit-converter",
    load: async () => (await import("@/components/tools/data-unit-converter")).DataUnitConverter,
    search: "?value=-5",
    field: { label: /^Size or speed$/ },
    says: /zero or more/i,
  },
  {
    slug: "subnet-calculator",
    load: async () => (await import("@/components/tools/subnet-calculator")).SubnetCalculator,
    search: "?ip=999.1.1.1",
    field: { label: /^Address and prefix$/ },
    says: /invalid ipv4 address/i,
  },
  {
    slug: "jwt-decoder",
    load: async () => (await import("@/components/tools/jwt-decoder")).JWTDecoder,
    type: { label: /^Token$/, value: "not.a.jwt" },
    field: { label: /^Token$/ },
    says: /\w{4,}/,
  },
  {
    slug: "json-formatter",
    load: async () => (await import("@/components/tools/json-formatter")).JSONFormatter,
    // user-event reads braces and brackets as key syntax, so the invalid value avoids both
    type: { label: /^JSON$/, value: "not json" },
    field: { label: /^JSON$/ },
    says: /\w{4,}/,
  },
]

afterEach(cleanup)

describe("3.3.1: a real error reaches the field that produced it", () => {
  it("still has cases to drive", () => {
    // a table that silently empties turns every assertion below into no assertion
    expect(CASES.length).toBeGreaterThanOrEqual(12)
  })

  it.each(CASES.map((c) => [c.slug, c] as const))("%s", async (slug, testCase) => {
    const Tool = await testCase.load()
    const { container } = render(<Tool />, { wrapper: Providers({ search: testCase.search }) })
    await settled(container, slug)

    if (testCase.type) {
      const target = within(container).getByLabelText(testCase.type.label)
      await userEvent.type(target, testCase.type.value)
      await settled(container, slug)
    }

    const field =
      "id" in testCase.field
        ? container.querySelector(`#${CSS.escape(testCase.field.id)}`)
        : within(container).getByLabelText(testCase.field.label)
    expect(field, `${slug}: no field matching ${JSON.stringify(testCase.field)}`).not.toBeNull()

    expect(
      field?.getAttribute("aria-invalid"),
      `${slug}: the value is rejected but the field is not marked invalid`
    ).toBe("true")

    const named = (field?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
    expect(named.length, `${slug}: the invalid field points at no description`).toBeGreaterThan(0)

    const described = named
      .map((id) => {
        const el = container.querySelector(`#${CSS.escape(id)}`)
        expect(el, `${slug}: aria-describedby names "${id}" but nothing renders it`).not.toBeNull()
        return el?.textContent ?? ""
      })
      .join(" ")

    expect(
      described,
      `${slug}: the description resolves but says nothing a user could act on`
    ).toMatch(testCase.says)
  })

  // the attributes have to come off again, or the field stays invalid and points at a gone message
  it.each(CASES.filter((c) => c.search).map((c) => [c.slug, c] as const))(
    "%s is clean when the value is valid",
    async (slug, testCase) => {
      const Tool = await testCase.load()
      const { container } = render(<Tool />, { wrapper: Providers({}) })
      await settled(container, slug)

      const field =
        "id" in testCase.field
          ? container.querySelector(`#${CSS.escape(testCase.field.id)}`)
          : within(container).getByLabelText(testCase.field.label)
      expect(field).not.toBeNull()
      expect(
        field?.getAttribute("aria-invalid"),
        `${slug}: the default value is valid but the field still reads invalid`
      ).not.toBe("true")
    }
  )
})
