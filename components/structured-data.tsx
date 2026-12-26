"use client"

import { usePathname } from "next/navigation"
import { structuredData } from "@/lib/structured-data"

export function StructuredData() {
  const data = structuredData(usePathname())
  if (!data) return null
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  )
}
