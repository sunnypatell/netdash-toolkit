import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"

const LINK =
  "text-link focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"

const SENDER_RULES = [
  ["Gmail", "https://support.google.com/a/answer/81126"],
  ["Yahoo", "https://senders.yahooinc.com/best-practices/"],
  [
    "Outlook.com",
    "https://support.microsoft.com/en-us/outlook/fix-ndr-error-550-5-7-515-in-outlook-com",
  ],
] as const

// the records are half of the answer, the message itself holds the rest
export function SpamSection({ domain, reason }: { domain: string; reason: string }) {
  return (
    <Section title="Your own mail lands in spam?" id="spam" className="scroll-mt-20">
      <div className="max-w-prose space-y-3 text-sm text-pretty">
        <p>{reason}</p>
        <ol className="ml-5 list-decimal space-y-2">
          <li>
            Open a message in the mailbox where it landed in spam, copy its headers, and paste them
            into the{" "}
            <AppLink href="/tools/email-header-analyzer/" className={LINK}>
              Email Header Analyzer
            </AppLink>
            . It shows which check failed, what the spam filter noted and which server sent it.
          </li>
          <li>
            Then look up the address of that server in the{" "}
            <AppLink
              href={`/tools/blocklist-check/?q=${encodeURIComponent(domain)}`}
              className={LINK}
            >
              Blocklist Check
            </AppLink>
            , and {domain} as well. Mail from a listed address is often refused or put in spam.
          </li>
          <li>
            If every check passed and nothing is listed, the filter judged what the mail says or how
            people react to it. Gmail and Yahoo want fewer than 3 in 1,000 messages reported as
            spam.
          </li>
        </ol>
        <p className="text-muted-foreground text-xs">
          Their rules for senders:{" "}
          {SENDER_RULES.map(([name, href], index) => (
            <span key={name}>
              {index > 0 && ", "}
              <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
                {name}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </span>
          ))}
          . For Gmail and Outlook.com, bulk starts at about 5,000 messages a day.
        </p>
      </div>
    </Section>
  )
}
