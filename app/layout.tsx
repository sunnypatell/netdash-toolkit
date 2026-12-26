import type React from "react"
import type { Metadata, Viewport } from "next"
import { Atkinson_Hyperlegible_Mono, Atkinson_Hyperlegible_Next } from "next/font/google"
import { ThemeProvider } from "@/components/theme-provider"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { WebAnalytics } from "@/components/web-analytics"
import { Toaster } from "sonner"
import { UrlStateProvider } from "@/components/url-state-provider"
import { offlineToolCount, tools } from "@/lib/tool-registry"
import { REPO_URL, SITE_NAME, SITE_TAGLINE, SITE_URL, canonical } from "@/lib/site"
import "./globals.css"

// drawn to keep 0/O and 1/l/I apart, which is the whole job of a typeface in an address
const ui = Atkinson_Hyperlegible_Next({ subsets: ["latin"], variable: "--font-ui" })
const data = Atkinson_Hyperlegible_Mono({ subsets: ["latin"], variable: "--font-data" })

export const metadata: Metadata = {
  // without metadataBase every og:image and canonical resolves relative and breaks once a card renders off-site
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME}: ${SITE_TAGLINE}`,
    // per-tool pages supply their own title and inherit the suffix
    template: `%s | ${SITE_NAME}`,
  },
  description: `${tools.length} network engineering tools: subnetting, DNS, TLS, packet maths and reference tables. Free, no account required, and ${offlineToolCount()} of them never send your input anywhere.`,
  applicationName: SITE_NAME,
  authors: [{ name: "Sunny Patel", url: "https://sunnypatel.net" }],
  creator: "Sunny Patel",
  keywords: [
    "network engineering",
    "subnet calculator",
    "cidr",
    "dns lookup",
    "network tools",
    "ipv6",
    "vlsm",
  ],
  alternates: { canonical: canonical("/") },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: `${SITE_NAME}: ${SITE_TAGLINE}`,
    description: `${tools.length} network engineering tools. Free, no account required.`,
    url: canonical("/"),
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME}: ${SITE_TAGLINE}`,
    description: `${tools.length} network engineering tools. Free, no account required.`,
  },
  robots: { index: true, follow: true },
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
    apple: "/icon.svg",
  },
}

export const viewport: Viewport = {
  // the header is the top edge of every page and paints --background, so the browser chrome matches
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0e10" },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`font-sans ${ui.variable} ${data.variable} antialiased`}>
        <script
          type="application/ld+json"
          // only claims that are verifiably true of this app: no ratings, review counts or publisher organisation
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebApplication",
              name: SITE_NAME,
              description: SITE_TAGLINE,
              url: canonical("/"),
              applicationCategory: "DeveloperApplication",
              operatingSystem: "Any",
              browserRequirements: "Requires JavaScript",
              isAccessibleForFree: true,
              offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
              author: { "@type": "Person", name: "Sunny Patel", url: "https://sunnypatel.net" },
              codeRepository: REPO_URL,
              license: "https://opensource.org/licenses/MIT",
            }),
          }}
        />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <UrlStateProvider>
            <AuthProvider>
              <ProjectProvider>{children}</ProjectProvider>
            </AuthProvider>
          </UrlStateProvider>
          {/* two toast systems were declared and neither mounted, so every "copied"/"saved"/"failed" message was silent */}
          <Toaster
            richColors
            closeButton
            position="bottom-right"
            // sonner's own greens and reds bypassed every token; these are pairs contrast.test.ts asserts
            style={
              {
                "--normal-bg": "var(--popover)",
                "--normal-text": "var(--popover-foreground)",
                "--normal-border": "var(--border)",
                "--success-bg": "var(--success-surface)",
                "--success-text": "var(--success)",
                "--success-border": "var(--border)",
                "--error-bg": "var(--destructive-surface)",
                "--error-text": "var(--destructive)",
                "--error-border": "var(--border)",
                "--warning-bg": "var(--warning-surface)",
                "--warning-text": "var(--warning)",
                "--warning-border": "var(--border)",
                "--info-bg": "var(--info-surface)",
                "--info-text": "var(--info)",
                "--info-border": "var(--border)",
              } as React.CSSProperties
            }
          />
        </ThemeProvider>
        <WebAnalytics />
      </body>
    </html>
  )
}
