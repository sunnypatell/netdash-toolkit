import type { Metadata } from "next"
import ShellLayout from "@/app/(shell)/layout"
import { MissingPage } from "@/components/missing-page"

export const metadata: Metadata = {
  title: "Page not found",
  description: "There is no page at this address.",
  // or it would inherit the home page's canonical
  alternates: {},
  robots: { index: false, follow: true },
}

export default function NotFound() {
  return (
    <ShellLayout>
      <MissingPage />
    </ShellLayout>
  )
}
