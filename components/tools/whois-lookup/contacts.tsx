import type { ReactNode } from "react"
import { CopyButton } from "@/components/ui/copy-button"
import { distinctContacts, type ParsedContact } from "@/lib/rdap"

const ROLE: Record<string, string> = {
  registrant: "Holder",
  registrar: "Registrar",
  administrative: "Administrative",
  technical: "Technical",
  abuse: "Abuse",
  billing: "Billing",
  noc: "Network operations",
  reseller: "Reseller",
  routing: "Routing",
  dnssec: "DNSSEC",
}

const roleName = (role: string) => ROLE[role] ?? `${role.charAt(0).toUpperCase()}${role.slice(1)}`

const linkClass =
  "text-link focus-visible:ring-ring rounded-sm break-all underline-offset-4 outline-none hover:underline focus-visible:ring-2"

function EmailLink({ email }: { email: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <a href={`mailto:${email}`} className={`${linkClass} font-mono`}>
        {email}
      </a>
      <CopyButton value={email} label={email} />
    </span>
  )
}

export function AbuseLine({ emails }: { emails: readonly string[] }) {
  if (emails.length === 0) return null
  return (
    <p className="flex flex-wrap items-center gap-x-3 text-sm">
      <span className="text-muted-foreground">Report abuse to</span>
      {emails.map((email) => (
        <EmailLink key={email} email={email} />
      ))}
    </p>
  )
}

export function WebLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

export function Contacts({
  contacts,
  withheld,
  unread = false,
  relay,
}: {
  contacts: readonly ParsedContact[]
  withheld: readonly string[]
  // the raw answer gives some, in a form this app cannot read
  unread?: boolean
  // who read the record for us and may have left some out
  relay?: string
}) {
  const shown = distinctContacts(contacts)
  return (
    <div className="space-y-3 text-sm">
      {shown.length > 0 && (
        <ul className="divide-y">
          {shown.map((contact, index) => {
            const lines = [contact.organization, contact.name].filter(Boolean)
            return (
              <li
                key={index}
                className="grid gap-x-6 gap-y-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[10rem_1fr]"
              >
                <p className="text-muted-foreground">{contact.roles.map(roleName).join(", ")}</p>
                <div className="min-w-0 space-y-1">
                  {[...new Set(lines)].map((line, row) => (
                    <p key={line} className={row === 0 ? "font-medium" : undefined}>
                      {line}
                    </p>
                  ))}
                  {contact.emails.map((email) => (
                    <p key={email}>
                      <EmailLink email={email} />
                    </p>
                  ))}
                  {contact.phones.map((phone) => (
                    <p key={phone} className="tabular font-mono">
                      {phone}
                    </p>
                  ))}
                  {contact.url && /^https?:/i.test(contact.url) && (
                    <p>
                      <WebLink href={contact.url}>Contact form</WebLink>
                    </p>
                  )}
                  {contact.address && <p className="text-muted-foreground">{contact.address}</p>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {withheld.length > 0 && (
        <p className="text-muted-foreground max-w-prose text-pretty">
          Held back by the registry or registrar: {withheld.join(", ")}.
        </p>
      )}
      {shown.length === 0 && withheld.length === 0 && (
        <p className="text-muted-foreground">
          {unread
            ? "The record gives its contacts in a form this page cannot read. See the raw answer below."
            : relay
              ? `${relay} passed on no contacts. The registry may still publish some.`
              : "The record names no contacts."}
        </p>
      )}
    </div>
  )
}
