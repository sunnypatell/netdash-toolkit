import type { Metadata } from "next"
import { AppLink } from "@/components/app-link"
import { SITE_NAME } from "@/lib/site"

// one address serves every emailed link, so the page narrows this title once it knows which
export const metadata: Metadata = {
  title: "Your email or password",
  description:
    "Finish a password reset, an email verification or an address change from a link sent to your inbox.",
  alternates: {},
  robots: { index: false, follow: false },
  // the address carries a one-time code
  referrer: "no-referrer",
}

export default function AuthActionLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-8 sm:py-16">
      <AppLink
        href="/"
        className="focus-visible:ring-ring text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center rounded-sm text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
      >
        {SITE_NAME}
      </AppLink>
      <main className="mt-4 space-y-5">{children}</main>
    </div>
  )
}
