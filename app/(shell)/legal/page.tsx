import { AppLink } from "@/components/app-link"
import { pageMetadata } from "@/lib/site"
import { LEGAL_PAGES } from "./document"

const TITLE = "Terms, privacy and credits"
const LEAD =
  "NetDash Toolkit is a free, independent student project. These four pages say what that means for you."

export const metadata = pageMetadata({ title: TITLE, description: LEAD, path: "/legal" })

export default function LegalIndex() {
  return (
    <div className="max-w-3xl space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold text-balance">{TITLE}</h1>
        <p className="text-pretty">{LEAD}</p>
      </header>
      <ul className="divide-y border-y">
        {LEGAL_PAGES.map((page) => (
          <li key={page.path}>
            <AppLink
              href={page.path}
              className="hover:bg-foreground/5 focus-visible:ring-ring block py-3 outline-none focus-visible:ring-2"
            >
              <span className="block font-medium">{page.title}</span>
              <span className="text-muted-foreground block text-sm text-pretty">{page.about}</span>
            </AppLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
