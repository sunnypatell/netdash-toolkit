import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { CategoryArt } from "@/app/og/art"
import { SITE_NAME, SITE_URL } from "@/lib/site"
import { searchCopyFor } from "@/lib/tool-metadata"
import { categoryLabelOf, getToolBySlug, tools } from "@/lib/tool-registry"

export const dynamic = "force-static"
export const dynamicParams = false

const INK = "#16181b"
const MUTED = "#565c65"

// pixels of a 1200 by 630 picture, not type on a page
const SIZE = { brand: 30, title: 80, text: 30, address: 24 }

const FONTS = [
  { file: "atkinson-next-400.ttf", name: "Next", weight: 400 },
  { file: "atkinson-next-600.ttf", name: "Next", weight: 600 },
  { file: "atkinson-mono-400.ttf", name: "Mono", weight: 400 },
] as const

const loadFonts = () =>
  Promise.all(
    FONTS.map(async ({ file, name, weight }) => ({
      name,
      weight,
      data: await readFile(join(process.cwd(), "app/og/fonts", file)),
    }))
  )

export function generateStaticParams() {
  return ["home", ...tools.map((tool) => tool.slug)].map((slug) => ({ name: `${slug}.png` }))
}

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const slug = (await params).name.replace(/\.png$/, "")
  const tool = getToolBySlug(slug)
  const host = new URL(SITE_URL).host
  const card = tool
    ? {
        title: searchCopyFor(tool).title,
        text: tool.description,
        label: categoryLabelOf(tool),
        address: `${host}/tools/${tool.slug}`,
      }
    : {
        title: "Look up any host, address or network",
        text: `${tools.length} network tools. Free, no account, no ads.`,
        label: "",
        address: host,
      }

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "56px 72px",
        background: "#fafaf8",
        color: INK,
        fontFamily: "Next",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", fontSize: SIZE.brand, fontWeight: 600 }}>
        <svg width="52" height="52" viewBox="0 0 64 64" fill="none">
          <rect width="64" height="64" rx="14" fill={INK} />
          <path
            d="M14 46 27 28l10 10 13-19"
            stroke="#eceef0"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="14" cy="46" r="5" fill="#eceef0" />
          <circle cx="27" cy="28" r="4" fill="#eceef0" />
          <circle cx="37" cy="38" r="4" fill="#eceef0" />
          <circle cx="50" cy="19" r="7" fill="#4fce8a" />
        </svg>
        <span style={{ marginLeft: 18 }}>{SITE_NAME}</span>
        <span style={{ marginLeft: "auto", color: MUTED, fontWeight: 400 }}>{card.label}</span>
      </div>
      <div
        style={{
          marginTop: 44,
          fontSize: SIZE.title,
          fontWeight: 600,
          lineHeight: 1.05,
          letterSpacing: "-0.03em",
          maxWidth: 1000,
          textWrap: "balance",
        }}
      >
        {card.title}
      </div>
      <div
        style={{
          marginTop: 20,
          fontSize: SIZE.text,
          lineHeight: 1.35,
          color: MUTED,
          maxWidth: 960,
        }}
      >
        {card.text}
      </div>
      <div style={{ display: "flex", marginTop: "auto" }}>
        <CategoryArt category={tool?.category} />
      </div>
      <div style={{ marginTop: 22, fontFamily: "Mono", fontSize: SIZE.address, color: MUTED }}>
        {card.address}
      </div>
    </div>,
    { width: 1200, height: 630, fonts: await loadFonts() }
  )
}
