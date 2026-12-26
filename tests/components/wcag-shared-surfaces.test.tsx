import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import axe from "axe-core"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { AppShell } from "@/components/app-shell"
import { CommandPalette, openCommandPalette } from "@/components/command-palette"
import { Dashboard } from "@/components/dashboard"
import { Sidebar } from "@/components/sidebar"
import { ToolBoundary } from "@/components/tool-boundary"
import { ToolShell } from "@/components/tool-shell"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { AccountSections } from "@/components/ui/account-settings-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { ResultCard } from "@/components/ui/result-card"
import { SaveToProject } from "@/components/ui/save-to-project"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { getToolBySlug } from "@/lib/tool-registry"

// the tool axe run covers tool components only, so these shared surfaces sat outside every gate

const AXE_OPTIONS: axe.RunOptions = {
  runOnly: {
    type: "tag",
    values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
  },
  // no layout engine, so contrast is asserted from the tokens instead
  rules: { "color-contrast": { enabled: false } },
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <NuqsTestingAdapter>
      <AuthProvider>
        <ProjectProvider>{children}</ProjectProvider>
      </AuthProvider>
    </NuqsTestingAdapter>
  )
}

async function violationsOf(root: HTMLElement) {
  // radix's focus guards are aria-hidden with tabindex=0, and this app neither owns nor can reach them
  const results = await axe.run(
    { include: [root], exclude: [["[data-radix-focus-guard]"]] } as unknown as HTMLElement,
    AXE_OPTIONS
  )
  return results.violations.map((v) => ({
    id: v.id,
    help: v.help,
    nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)),
  }))
}

// the dialog itself is empty without a signed-in user, so its contents are mounted with one
function AccountSettings() {
  return (
    <Dialog open>
      <DialogContent>
        <DialogTitle>Account</DialogTitle>
        <DialogDescription>
          It holds your projects and the details below, nothing else.
        </DialogDescription>
        <AccountSections
          user={{
            uid: "u1",
            email: "ada@example.com",
            displayName: null,
            photoURL: null,
            emailVerified: false,
            hasPassword: true,
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function Crashed(): never {
  throw new Error("made up")
}

const SURFACES: Array<[string, () => React.ReactElement]> = [
  ["account settings dialog", () => <AccountSettings />],
  [
    "result card",
    () => (
      <ResultCard
        title="Subnet"
        description="Derived from the address and mask"
        badges={[{ label: "IPv4" }, { label: "/24", variant: "secondary" }]}
        data={[{ label: "Network", value: "10.0.0.0", copyable: true }]}
      />
    ),
  ],
  [
    "save to project",
    () => (
      <SaveToProject
        itemType="subnet"
        itemName="10.0.0.0/24"
        itemData={{ cidr: "10.0.0.0/24" }}
        toolSource="network-calculator"
      />
    ),
  ],
  ["load from project", () => <LoadFromProject itemType="subnet" onLoad={() => {}} />],
  ["home page", () => <Dashboard />],
  ["navigation drawer", () => <Sidebar variant="drawer" />],
  [
    "app shell around a tool",
    () => (
      <AppShell>
        <ToolShell slug="lookup">
          <h1>Lookup</h1>
        </ToolShell>
      </AppShell>
    ),
  ],
  [
    "crashed tool",
    () => (
      <ToolBoundary tool={getToolBySlug("lookup")!} onCrash={() => {}} onReset={() => {}}>
        <Crashed />
      </ToolBoundary>
    ),
  ],
  [
    "alert, both variants",
    () => (
      <div>
        <Alert>
          <AlertTitle>Saved</AlertTitle>
          <AlertDescription>Your project was saved.</AlertDescription>
        </Alert>
        <Alert variant="destructive">
          <AlertTitle>Failed</AlertTitle>
          <AlertDescription>That email is already in use.</AlertDescription>
        </Alert>
      </div>
    ),
  ],
]

// load from project renders nothing until a compatible item is saved, so it needs one to scan
const SEEDS: Record<string, () => void> = {
  // react prints what a boundary catches
  "crashed tool": () => vi.spyOn(console, "error").mockImplementation(() => {}),
  "load from project": () =>
    localStorage.setItem(
      "netdash-projects",
      JSON.stringify([
        {
          id: "p1",
          name: "Lab",
          description: "",
          tags: [],
          createdAt: 1,
          updatedAt: 1,
          items: [{ id: "i1", type: "subnet", name: "10.0.0.0/24", data: {}, createdAt: 1 }],
        },
      ])
    ),
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

// radix portals to body, so scanning `container` handed axe zero nodes; this floor makes that fail
const MINIMUM_NODES: Record<string, number> = {
  "account settings dialog": 40,
  "paste parser": 5,
  "result card": 10,
  "save to project": 2,
  "load from project": 2,
  "home page": 300,
  "navigation drawer": 100,
  "app shell around a tool": 150,
  "crashed tool": 10,
  "alert, both variants": 8,
}

describe("wcag 2.2 aa: the shared surfaces the tool suite never renders", () => {
  it.each(SURFACES)("%s has no detectable violations", async (name, mount) => {
    SEEDS[name]?.()
    const { baseElement } = render(<Providers>{mount()}</Providers>)
    const scanned = baseElement.querySelectorAll("*").length
    expect(scanned, `${name}: axe was handed ${scanned} nodes`).toBeGreaterThanOrEqual(
      MINIMUM_NODES[name]
    )
    const violations = await violationsOf(baseElement)
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([])
  })
})

describe("wcag 2.2 aa: search, in the states someone meets it in", () => {
  async function scan(minimum: number) {
    expect(document.body.querySelectorAll("*").length).toBeGreaterThanOrEqual(minimum)
    const violations = await violationsOf(document.body)
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([])
  }

  it("the palette, before and after typing", async () => {
    const user = userEvent.setup()
    render(
      <Providers>
        <CommandPalette />
      </Providers>
    )
    act(() => openCommandPalette())
    await scan(200)
    await user.keyboard("8.8.8.8")
    await screen.findByRole("heading", { name: "IPv4 address 8.8.8.8" })
    await scan(50)
    await user.clear(screen.getByRole("combobox"))
    await user.keyboard("zzqx")
    await scan(10)
  })

  it("the home page with an answer on it", async () => {
    const user = userEvent.setup()
    render(
      <Providers>
        <Dashboard />
      </Providers>
    )
    await user.type(screen.getByRole("combobox"), "10.20.0.0/22")
    await screen.findByText("255.255.252.0")
    await scan(80)
  })
})

describe("4.1.2 name, role, value: what a repeated button acts on", () => {
  it("every Change button in the account settings says which setting it changes", () => {
    render(
      <Providers>
        <AccountSettings />
      </Providers>
    )
    const described = screen
      .getAllByRole("button", { name: /^(Change|Delete)$/ })
      .map((b) => document.getElementById(b.getAttribute("aria-describedby") ?? "")?.textContent)
    expect(described).toEqual(["Name", "Email", "Password", "Delete account"])
  })
})

describe("2.4.7 focus visible: the tab panel is a real tab stop", () => {
  it("a TabsContent draws a focus indicator rather than only clearing the outline", async () => {
    const { container } = render(
      <Tabs defaultValue="one">
        <TabsList>
          <TabsTrigger value="one">One</TabsTrigger>
        </TabsList>
        <TabsContent value="one">
          <p>static text with no focusable child</p>
        </TabsContent>
      </Tabs>
    )
    const panel = container.querySelector('[data-slot="tabs-content"]') as HTMLElement
    expect(panel.getAttribute("tabindex")).toBe("0")
    expect(panel.className).toMatch(/focus-visible:ring/)
  })
})

describe("3.3.1 / 4.1.3: the shared dialogs identify their own errors", () => {
  it("a password that is too short is tied to the field and announced", async () => {
    const user = userEvent.setup()
    render(
      <Providers>
        <AccountSettings />
      </Providers>
    )

    await user.click(screen.getAllByRole("button", { name: "Change" })[2])
    const next = screen.getByLabelText("New password")
    await user.type(next, "short")
    await user.tab()

    expect(next.getAttribute("aria-invalid")).toBe("true")
    const id = next.getAttribute("aria-describedby")
    expect(id, "the rejected field points at no description").toBeTruthy()

    const message = document.getElementById(id!)
    expect(message, `aria-describedby names "${id}" but nothing renders it`).not.toBeNull()
    expect(message?.textContent).toMatch(/at least 8/i)
    // and it has to be in something that announces, or it is only visible
    expect(message?.closest('[role="status"], [role="alert"], [aria-live]')).not.toBeNull()
  })

  // the destructive variant already announced; the default carried no role, so success was silent
  it("a non-destructive Alert is a polite live region", () => {
    const { container } = render(
      <Alert>
        <AlertTitle>Saved</AlertTitle>
      </Alert>
    )
    expect(container.querySelector("[data-slot=alert]")?.getAttribute("role")).toBe("status")
  })

  it("a destructive Alert still interrupts, because it reports a failure", () => {
    const { container } = render(
      <Alert variant="destructive">
        <AlertTitle>Failed</AlertTitle>
      </Alert>
    )
    expect(container.querySelector("[data-slot=alert]")?.getAttribute("role")).toBe("alert")
  })
})
