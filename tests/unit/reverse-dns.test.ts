import { describe, expect, it } from "vitest"
import { reverseDnsName } from "@/lib/reverse-dns"

describe("reverseDnsName", () => {
  it("builds the in-addr.arpa name for ipv4 (rfc 1035 3.5)", () => {
    expect(reverseDnsName("192.0.2.10")).toBe("10.2.0.192.in-addr.arpa")
    expect(reverseDnsName("8.8.8.8")).toBe("8.8.8.8.in-addr.arpa")
  })

  it("builds the reversed-nibble ip6.arpa name (rfc 3596 2.5)", () => {
    expect(reverseDnsName("2001:db8::1")).toBe(
      "1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa"
    )
  })

  it("returns null for a name, which needs no rewriting", () => {
    expect(reverseDnsName("example.com")).toBeNull()
    expect(reverseDnsName("")).toBeNull()
  })
})
