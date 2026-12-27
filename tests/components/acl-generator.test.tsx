import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { NuqsTestingAdapter } from "nuqs/adapters/testing"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ACLGenerator } from "@/components/tools/acl-generator"

const { save, load } = vi.hoisted(() => ({
  save: vi.fn(),
  load: { data: {} as Record<string, unknown> },
}))
vi.mock("@/components/ui/save-to-project", () => ({
  SaveToProject: (props: { itemData: Record<string, unknown> }) => {
    save(props.itemData)
    return null
  },
}))
vi.mock("@/components/ui/load-from-project", () => ({
  LoadFromProject: ({ onLoad }: { onLoad: (data: Record<string, unknown>) => void }) => (
    <button type="button" onClick={() => onLoad(load.data)}>
      Load
    </button>
  ),
}))

const open = (searchParams = "") =>
  render(
    <NuqsTestingAdapter searchParams={searchParams} hasMemory>
      <ACLGenerator />
    </NuqsTestingAdapter>
  )

const config = () => document.querySelector("pre")?.textContent ?? ""
const add = (text: string) => {
  const box = screen.getByLabelText("Add rules")
  fireEvent.change(box, { target: { value: text } })
  fireEvent.keyDown(box, { key: "Enter" })
}
const paste = (text: string) =>
  fireEvent.paste(screen.getByLabelText("Add rules"), { clipboardData: { getData: () => text } })

beforeEach(() => save.mockClear())
afterEach(cleanup)

describe("acl generator", () => {
  it("replaces the example with the first typed rule and appends the next", () => {
    open()
    expect(config()).toContain("ip access-list extended OUTSIDE-IN")
    add("allow tcp 10.0.0.0/8 any 443")
    add("deny udp any any 53")
    expect(config()).toBe(
      [
        "ip access-list extended OUTSIDE-IN",
        " 10 permit tcp 10.0.0.0 0.255.255.255 any eq 443",
        " 20 deny udp any any eq 53",
        " 30 deny ip any any",
        "exit",
      ].join("\n")
    )
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(config()).not.toContain("deny udp any any eq 53")
  })

  it("keeps the text and says why when a line is not a rule", () => {
    open()
    add("tcp 10.0.0.0/8 any 443")
    const box = screen.getByLabelText("Add rules")
    expect(box).toHaveProperty("value", "tcp 10.0.0.0/8 any 443")
    expect(box.getAttribute("aria-invalid")).toBe("true")
  })

  it("imports a pasted cisco list with its name, and lists what it skipped", () => {
    open()
    paste(`ip access-list extended BRANCH
 permit tcp any object-group WEB eq 443
 permit udp any host 192.0.2.53 eq 53
 permit ip any any`)
    expect(config()).toContain("ip access-list extended BRANCH")
    expect(config()).toContain("20 permit ip any any")
    expect(screen.getByText(/Read 1 rule from BRANCH/)).toBeTruthy()
    expect(screen.getByText(/object-group, which has to be expanded first/)).toBeTruthy()
  })

  it("holds the config back while a rule is wrong, and fixes a mask in one click", () => {
    open("?rules=permit;tcp;10.0.0.0 255.255.255.0;;any;443;;")
    expect(config()).toBe("")
    expect(screen.getByText("Finish rule 1 to see the config.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Export" })).toHaveProperty("disabled", true)
    fireEvent.click(screen.getByRole("button", { name: "Use 10.0.0.0/24" }))
    expect(config()).toContain("permit tcp 10.0.0.0 0.0.0.255 any eq 443")
  })

  it("does not call an empty box an error", () => {
    open()
    fireEvent.click(screen.getByRole("button", { name: "Blank rule" }))
    const source = screen.getByLabelText("Source of rule 5")
    expect(source.getAttribute("aria-invalid")).toBeNull()
    expect(document.activeElement).toBe(source)
    expect(screen.getByText("Finish rule 5 to see the config.")).toBeTruthy()
  })

  it("reorders from the keyboard and keeps focus on the rule", () => {
    open("?rules=permit;tcp;10.0.0.1;;any;80;;%0Adeny;tcp;10.0.0.2;;any;80;;")
    const second = screen.getByLabelText("Source of rule 2")
    second.focus()
    fireEvent.keyDown(second, { key: "ArrowUp", altKey: true })
    expect(document.activeElement).toHaveProperty("value", "10.0.0.2")
    expect(config().indexOf("10.0.0.2")).toBeLessThan(config().indexOf("10.0.0.1"))
    expect(screen.getByText("Rule 2 is now rule 1.")).toBeTruthy()
  })

  it("keeps focus on the list when a button takes itself away", () => {
    open()
    const list = screen.getByRole("group", { name: "Rules, first match wins" })
    const press = (name: string) => {
      const button = screen.getByRole("button", { name })
      button.focus()
      fireEvent.click(button)
    }
    for (const rule of [4, 3, 2, 1]) press(`Delete rule ${rule}`)
    expect(document.activeElement).toBe(list)
    screen.getByLabelText("Add rules").focus()
    press("Undo")
    expect(document.activeElement).toBe(list)
    press("Clear")
    expect(document.activeElement).toBe(list)
  })

  it("reports a hidden rule and shows which rule a packet stops at", () => {
    open(
      "?rules=deny;tcp;any;;192.0.2.10;;;%0Apermit;tcp;10.0.0.0/8;;192.0.2.10;443;;&packet=tcp 10.1.1.1 192.0.2.10 443"
    )
    expect(screen.getByText(/Rule 2 never matches: rule 1 denies all of it first/)).toBeTruthy()
    const section = screen.getByRole("region", { name: "Test a packet" })
    expect(within(section).getByRole("status").textContent).toMatch(/^Denied by rule 1/)
    expect(screen.getByText("The test packet stops here.")).toBeTruthy()
  })

  it("reads pasted lines by their numbers, and says so", () => {
    open()
    paste(`ip access-list extended BRANCH
 10 permit tcp any host 192.0.2.10 eq 443
 20 permit ip any any
 15 deny tcp any any eq 23`)
    expect(config()).toContain(" 20 deny tcp any any eq 23\n 30 permit ip any any")
    expect(screen.getByText(/Read 2 rules.*in the order of their line numbers/)).toBeTruthy()
  })

  it("warns about a port that only a rule left out of the config denies", () => {
    const rules = "&rules=deny;tcp;any;;any;22;;%0Apermit;tcp;any;;any;22-23;;"
    open(`?platform=cisco-ios${rules}`)
    expect(screen.getByText("Rule 2 opens Telnet (23) to any source.")).toBeTruthy()
    cleanup()
    open(`?platform=aws-sg${rules}`)
    expect(screen.getByText("Rule 2 opens SSH (22) and Telnet (23) to any source.")).toBeTruthy()
  })

  it("lets a reply through where the platform does, and stops at no rule", () => {
    const reply = "&packet=tcp 203.0.113.5 443 192.0.2.10 50000 established"
    const answer = (platform: string) => {
      open(`?platform=${platform}&rules=permit;tcp;any;;192.0.2.10;443;;${reply}`)
      const section = screen.getByRole("region", { name: "Test a packet" })
      return within(section).getByRole("status").textContent
    }
    expect(answer("iptables")).toBe(
      "Permitted without reading the rules, because the chain lets replies through for every connection it allowed."
    )
    expect(screen.queryByText("The test packet stops here.")).toBeNull()
    cleanup()
    expect(answer("cisco-ios")).toBe("Denied by the last line, because no rule matches it.")
  })

  it("warns that blocking one network blocks them all, and opens the rest in one press", () => {
    open()
    add("block 192.168.50.0/24")
    expect(config()).toContain("20 deny ip any any")
    const permit = () => screen.queryByRole("button", { name: "Permit everything else" })
    permit()!.focus()
    fireEvent.click(permit()!)
    expect(config()).toContain("10 deny ip 192.168.50.0 0.0.0.255 any")
    expect(config()).toContain("20 permit ip any any")
    expect(permit()).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText("Everything else"))
    // an undo here would take every later rule with it, and the menu already turns it back
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    cleanup()
    open("?rules=deny;ip;192.168.50.0/24;;any;;;")
    expect(permit()).toBeTruthy()
    // half a list has no last word yet
    fireEvent.click(screen.getByRole("button", { name: "Blank rule" }))
    expect(permit()).toBeNull()
    cleanup()
    // a security group could not write the rule once the rest is open
    open("?platform=aws-sg&rules=deny;ip;192.168.50.0/24;;any;;;")
    expect(screen.getByText(/This list allows nothing: every rule denies/)).toBeTruthy()
    expect(permit()).toBeNull()
    cleanup()
    // windows keeps the allow rules it already has, so one block is a whole list there
    open("?platform=windows-firewall&rules=deny;tcp;any;;any;445;;")
    expect(screen.queryByText(/This list allows nothing/)).toBeNull()
    expect(config()).toContain("-Action Block -Protocol TCP -LocalPort 445")
  })

  it("opens a link in the platform it names, and says which rules do not fit", () => {
    open("?platform=azure-nsg&rules=permit;gre;any;;any;;;%0Apermit;tcp;any;;any;443;;")
    expect(screen.getByText(/1 rule left out, because Azure NSG has no exact match/)).toBeTruthy()
    expect(config()).toContain("--destination-port-ranges 443")
    cleanup()
    // two reasons, one rule
    open("?platform=azure-nsg&rules=permit;icmp;10.0.0.1 0.0.255.0;;any;echo;;")
    expect(screen.getByText(/1 rule left out/)).toBeTruthy()
  })

  it("loads a project saved by the previous version and saves one that round-trips", () => {
    load.data = {
      aclName: "101",
      aclType: "extended",
      platform: "cisco-ios",
      rules: [
        {
          id: "1",
          action: "permit",
          protocol: "tcp",
          sourceNetwork: "any",
          destNetwork: "192.0.2.10",
          destWildcard: "0.0.0.0",
          destPortOperator: "eq",
          destPort: "443",
          description: "web",
        },
      ],
      generatedConfig: "",
    }
    open()
    fireEvent.click(screen.getByRole("button", { name: "Load" }))
    const expected = [
      "access-list 101 remark web",
      "access-list 101 permit tcp any host 192.0.2.10 eq 443",
      "access-list 101 deny ip any any",
    ].join("\n")
    expect(config()).toBe(expected)

    load.data = save.mock.lastCall![0] as Record<string, unknown>
    cleanup()
    open()
    fireEvent.click(screen.getByRole("button", { name: "Load" }))
    expect(config()).toBe(expected)
  })
})
