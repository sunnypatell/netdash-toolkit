import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SignInDialog } from "@/components/ui/sign-in-dialog"
import { UserMenu } from "@/components/header"

const auth = {
  isConfigured: true,
  user: null as { uid: string; email: string; displayName: null } | null,
  signInOpen: true,
  setSignInOpen: vi.fn(),
  prepare: vi.fn(),
  account: vi.fn(async () => null),
}

vi.mock("@/contexts/auth-context", () => ({ useAuth: () => auth }))
vi.mock("@/contexts/project-context", () => ({
  useProjects: () => ({ projects: [], sync: { status: "synced", pending: 0, refused: new Map() } }),
}))

afterEach(() => {
  cleanup()
  auth.user = null
  auth.signInOpen = true
  vi.clearAllMocks()
})

const button = (name: string) => screen.getByRole("button", { name })
const described = (control: HTMLElement) =>
  document.getElementById(control.getAttribute("aria-describedby") ?? "")?.textContent

async function fill(password: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText("Email"), "ada@example.com")
  await user.type(screen.getByLabelText("Password"), password)
  return user
}

describe("the sign-in dialog", () => {
  it("still signs in with a password from when six characters were enough", async () => {
    render(<SignInDialog />)
    const user = await fill("abcdef")
    await user.click(button("Sign in"))
    expect(auth.account).toHaveBeenCalledTimes(1)
  })

  it("asks for eight in a new account", async () => {
    render(<SignInDialog />)
    await userEvent.click(button("Create an account"))
    const user = await fill("abcdefg")
    await user.click(button("Create account"))
    expect(auth.account).not.toHaveBeenCalled()
    expect(described(screen.getByLabelText("Password"))).toMatch(/at least 8 characters/i)

    await user.type(screen.getByLabelText("Password"), "h")
    await user.click(button("Create account"))
    expect(auth.account).toHaveBeenCalledTimes(1)
  })

  it("says what creating an account means beside every button that can create one", async () => {
    render(<SignInDialog />)
    const terms = /agree to the terms.*13 or older/
    expect(described(button("Continue with Google"))).toMatch(terms)

    await userEvent.click(button("Create an account"))
    expect(described(button("Continue with Google"))).toMatch(terms)
    expect(described(button("Create account"))).toMatch(terms)
    for (const link of screen.getAllByRole("link"))
      expect(link.getAttribute("target")).toBe("_blank")
  })
})

describe("the account menu", () => {
  it("hands the focus to the sign-in button when the account leaves", async () => {
    auth.signInOpen = false
    auth.user = { uid: "u1", email: "ada@example.com", displayName: null }
    const { rerender } = render(<UserMenu />)
    ;(await screen.findByRole("button", { name: "Account menu for ada@example.com" })).focus()
    auth.user = null
    rerender(<UserMenu />)
    expect(document.activeElement).toBe(button("Sign in"))
  })
})
