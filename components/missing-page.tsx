"use client"

import { useState, useSyncExternalStore, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { AppLink } from "@/components/app-link"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useQuickAnswer } from "@/components/use-quick-answer"
import { suggestTools, wordsInPath } from "@/lib/missing-page"

const never = () => () => {}

export function MissingPage() {
  const router = useRouter()
  // one 404.html answers for every address, so the address is only known in the browser
  const path = useSyncExternalStore(
    never,
    () => window.location.pathname,
    () => ""
  )
  const [typed, setTyped] = useState<string | null>(null)
  const query = typed ?? wordsInPath(path)
  const answer = useQuickAnswer(typed ?? "")
  const { tools, matched } = suggestTools(query)

  const open = (event: FormEvent) => {
    event.preventDefault()
    router.push(answer?.actions[0]?.href ?? `/tools/${tools[0].slug}/`)
  }

  return (
    <div className="max-w-2xl space-y-8 pt-2 sm:pt-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
          There is no page at this address
        </h1>
        {path && <p className="text-muted-foreground mt-2 font-mono text-sm break-all">{path}</p>}
      </div>

      <form onSubmit={open} role="search">
        <Field
          label="Find a tool"
          hint="A word like dns or vlan, or a domain, IP address or CIDR block"
        >
          {(control) => (
            <div className="flex gap-2">
              <Input
                {...control}
                value={query}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="go"
                className="h-11"
              />
              <Button type="submit" className="h-11 px-5">
                Open
              </Button>
            </div>
          )}
        </Field>
      </form>

      <section aria-labelledby="suggested">
        <h2 id="suggested" className="border-b pb-2 text-lg font-semibold">
          {matched ? "Closest matches" : "Popular tools"}
        </h2>
        <ul>
          {answer?.actions.map((action) => (
            <li key={action.href} className="border-b">
              <AppLink
                href={action.href}
                className="focus-visible:ring-ring hover:text-link block rounded-sm py-2.5 text-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-2"
              >
                {action.label}
              </AppLink>
            </li>
          ))}
          {tools.map((tool) => (
            <li key={tool.slug} className="border-b">
              <AppLink
                href={`/tools/${tool.slug}/`}
                className="group focus-visible:ring-ring block rounded-sm py-2.5 outline-none focus-visible:ring-2"
              >
                <span className="group-hover:text-link text-sm font-semibold underline-offset-4 group-hover:underline">
                  {tool.title}
                </span>
                <span className="text-muted-foreground mt-0.5 block text-sm text-pretty">
                  {tool.description}
                </span>
              </AppLink>
            </li>
          ))}
        </ul>
        <p className="pt-4 text-sm">
          <AppLink href="/" className="text-link underline-offset-4 hover:underline">
            See every tool
          </AppLink>
        </p>
      </section>
    </div>
  )
}
