import type { CSSProperties, ReactNode } from "react"
import type { Metadata, Viewport } from "next"
import localFont from "next/font/local"
import { Toaster } from "sonner"
import { OfflinePages } from "@/components/offline-pages"
import { StructuredData } from "@/components/structured-data"
import { ThemeColor } from "@/components/theme-color"
import { ThemeProvider } from "@/components/theme-provider"
import { UrlStateProvider } from "@/components/url-state-provider"
import { WebAnalytics } from "@/components/web-analytics"
import { AuthProvider } from "@/contexts/auth-context"
import { ProjectProvider } from "@/contexts/project-context"
import { SITE_NAME, SITE_URL, THEME_COLORS, pageMetadata } from "@/lib/site"
import { offlineToolCount, tools } from "@/lib/tool-registry"
import "./common"
import "./globals.css"

// drawn to keep 0/O and 1/l/I apart, which is the whole job of a typeface in an address
const ui = localFont({
  src: "./fonts/atkinson-next.woff2",
  weight: "400 700",
  variable: "--font-ui",
  adjustFontFallback: "Arial",
})
// its fallback is a monospace face in globals.css: next can only size arial or times
const data = localFont({
  src: "./fonts/atkinson-mono.woff2",
  weight: "400 700",
  variable: "--font-data",
  adjustFontFallback: false,
})

const HOME_TITLE = "Free network tools: subnet, DNS, ping and IP lookup"

const home = pageMetadata({
  title: HOME_TITLE,
  description: `${tools.length} free tools for subnets, DNS, IP and domain lookups, ping, TLS and email checks. No account, and ${offlineToolCount()} of them never send your input anywhere.`,
  path: "/",
})

export const metadata: Metadata = {
  ...home,
  metadataBase: new URL(SITE_URL),
  title: { default: `${HOME_TITLE} | NetDash`, template: `%s | ${SITE_NAME}` },
  applicationName: SITE_NAME,
  authors: [{ name: "Sunny Patel", url: "https://sunnypatel.net" }],
  creator: "Sunny Patel",
  robots: { index: true, follow: true },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
}

const toastColors = {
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
} as CSSProperties

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`font-sans ${ui.variable} ${data.variable} antialiased`}>
        {/* enter pressed before the page has started would reload it and empty the field */}
        <script
          dangerouslySetInnerHTML={{
            __html: 'addEventListener("submit",function(e){e.preventDefault()})',
          }}
        />
        <StructuredData />
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <ThemeColor />
          <UrlStateProvider>
            <AuthProvider>
              <ProjectProvider>{children}</ProjectProvider>
            </AuthProvider>
          </UrlStateProvider>
          <Toaster richColors closeButton position="bottom-right" style={toastColors} />
        </ThemeProvider>
        <OfflinePages build={process.env.NETDASH_BUILD} />
        <WebAnalytics />
      </body>
    </html>
  )
}
