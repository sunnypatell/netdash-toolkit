"use client"

import { ErrorScreen, type ErrorScreenProps } from "@/components/error-screen"

export default function AppError(props: ErrorScreenProps) {
  return (
    <main className="mx-auto px-4 py-6 sm:px-6">
      <ErrorScreen {...props} />
    </main>
  )
}
