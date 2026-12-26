import type { ReactNode } from "react"
import { AppLink } from "@/components/app-link"
import { Section } from "@/components/net/section"
import { REPO_URL } from "@/lib/site"
import { getToolBySlug } from "@/lib/tool-registry"
import { cn } from "@/lib/utils"

// one version for all of them: raise it when the meaning of any page changes
const VERSION = "1.0"
const UPDATED = { iso: "2026-12-26", text: "26 December 2026" }

export const LEGAL_PAGES = [
  {
    path: "/legal/terms/",
    title: "Terms of use",
    label: "Terms",
    about: "What you can expect from NetDash Toolkit, and what you cannot.",
  },
  {
    path: "/legal/privacy/",
    title: "Privacy",
    label: "Privacy",
    about: "What happens to what you type, who receives it, and what an account stores.",
  },
  {
    path: "/legal/acceptable-use/",
    title: "Acceptable use",
    label: "Acceptable use",
    about: "Which systems you may test, and what the tools must not be used for.",
  },
  {
    path: "/legal/credits/",
    title: "Credits",
    label: "Credits",
    about: "The data, services, fonts and software behind the tools, with their licences.",
  },
] as const

export type LegalPath = (typeof LEGAL_PAGES)[number]["path"]

export const legalPage = (path: LegalPath) => LEGAL_PAGES.find((page) => page.path === path)!

const focusRing = "focus-visible:ring-ring rounded-sm outline-none focus-visible:ring-2"

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  const className = cn("text-link underline underline-offset-4", focusRing)
  if (href.startsWith("http"))
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    )
  // the docs are a separate static build the router does not know. a text file has no way back
  if (href.startsWith("#") || href.startsWith("/docs/") || href.endsWith(".txt"))
    return (
      <a href={href} download={href.endsWith(".txt") || undefined} className={className}>
        {children}
      </a>
    )
  return (
    <AppLink href={href} className={className}>
      {children}
    </AppLink>
  )
}

// the name on the tool's own page, which the registry owns
export function ToolLink({ slug }: { slug: string }) {
  return <TextLink href={`/tools/${slug}/`}>{getToolBySlug(slug)?.title ?? slug}</TextLink>
}

interface LegalPageProps {
  path: LegalPath
  lead: string
  children: ReactNode
}

export function LegalPage({ path, lead, children }: LegalPageProps) {
  return (
    <article className="max-w-3xl space-y-8">
      <header className="space-y-3">
        <nav aria-label="Legal pages" className="-mx-2 flex flex-wrap">
          {LEGAL_PAGES.map((page) => (
            <AppLink
              key={page.path}
              href={page.path}
              aria-current={page.path === path ? "page" : undefined}
              className={cn(
                "text-muted-foreground hover:text-foreground aria-[current=page]:text-foreground inline-flex min-h-9 items-center px-2 text-sm aria-[current=page]:font-medium",
                focusRing
              )}
            >
              {page.label}
            </AppLink>
          ))}
        </nav>
        <h1 className="text-2xl font-semibold text-balance">{legalPage(path).title}</h1>
        <p className="text-pretty">{lead}</p>
        <p className="text-muted-foreground text-sm">
          Version {VERSION}, <time dateTime={UPDATED.iso}>{UPDATED.text}</time>
        </p>
      </header>
      {children}
    </article>
  )
}

export function Clause({
  title,
  id,
  children,
}: {
  title: string
  id?: string
  children: ReactNode
}) {
  return (
    <Section title={title} id={id} className="scroll-mt-4">
      <div className="space-y-3 leading-relaxed text-pretty">{children}</div>
    </Section>
  )
}

export function Bullets({ children }: { children: ReactNode }) {
  return <ul className="marker:text-muted-foreground list-disc space-y-1.5 pl-5">{children}</ul>
}

type TermRow = readonly [term: string, text: ReactNode, href?: string]

// a term beside its text, stacked on a phone
export function Terms({ items }: { items: readonly TermRow[] }) {
  return (
    <dl className="divide-y">
      {items.map(([term, text, href]) => (
        <div
          key={term}
          className="gap-x-6 py-2.5 first:pt-0 sm:grid sm:grid-cols-[12rem_minmax(0,1fr)]"
        >
          <dt className="font-medium">{href ? <TextLink href={href}>{term}</TextLink> : term}</dt>
          <dd className="text-pretty">{text}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ContactClause({ children }: { children?: ReactNode }) {
  return (
    <Clause title="Contact" id="contact">
      <p>
        <TextLink href={`${REPO_URL}/issues`}>Open an issue on GitHub</TextLink>. Issues are public,
        so leave private details out of them. For anything that should stay private, such as a
        security problem or a question about your data, the{" "}
        <TextLink href={`${REPO_URL}/security/policy`}>security policy</TextLink> has the private
        way to get in touch.
      </p>
      {children}
    </Clause>
  )
}
