import type { Metadata } from "next"

// one place for the canonical origin and the app's public identity
export const SITE_URL = "https://netdash-toolkit.vercel.app"
export const SITE_NAME = "NetDash Toolkit"
export const SITE_TAGLINE = "Network engineering tools that run in your browser"

export const REPO_URL = "https://github.com/sunnypatell/netdash-toolkit"

// --background in app/globals.css: browser chrome and the install splash cannot read a css variable
export const THEME_COLORS = { light: "#fafaf8", dark: "#0d0e10" } as const

// next.config sets trailingSlash, so a canonical without one points at a redirect
export function canonical(path = "/"): string {
  const clean = path.startsWith("/") ? path : `/${path}`
  const withSlash = clean.endsWith("/") ? clean : `${clean}/`
  return new URL(withSlash, SITE_URL).href
}

export function shareImage(name: string): string {
  return `/og/${name}.png`
}

interface PageInfo {
  title: string
  description: string
  path: string
  // a name app/og renders: a tool slug, or "home"
  image?: string
}

// a page's own openGraph replaces the layout's instead of merging with it, so every page states all of it
export function pageMetadata({ title, description, path, image = "home" }: PageInfo): Metadata {
  const url = canonical(path)
  const images = [
    { url: shareImage(image), width: 1200, height: 630, alt: `${title}, ${SITE_NAME}` },
  ]
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      locale: "en_US",
      title,
      description,
      url,
      images,
    },
    twitter: { card: "summary_large_image", title, description, images },
  }
}
