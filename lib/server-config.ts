import type { ServerClue } from "@/lib/http-response"

export interface HeaderLine {
  name: string
  value: string
  // the site sends this header already, and a second one would not count
  replaces?: boolean
}

export type ServerKind = "nginx" | "apache" | "caddy" | "cloudflare" | "vercel" | "next"

export const SERVER_KINDS: { id: ServerKind; label: string; where: string }[] = [
  {
    id: "nginx",
    label: "nginx",
    where: "In the server block. An add_header inside a location replaces all of these there.",
  },
  {
    id: "apache",
    label: "Apache",
    where: "In the virtual host or .htaccess. Needs mod_headers.",
  },
  { id: "caddy", label: "Caddy", where: "In the site block of the Caddyfile." },
  {
    id: "cloudflare",
    label: "Cloudflare Pages",
    where:
      "In a file named _headers, which Netlify reads too. For a proxied site, set the same values under Rules, Transform Rules, Modify response header.",
  },
  { id: "vercel", label: "Vercel", where: "In vercel.json at the root of the project." },
  { id: "next", label: "Next.js", where: "In next.config.js. A static export ignores it." },
]

export function parseHeaderLine(line: string): HeaderLine {
  const split = line.indexOf(":")
  return { name: line.slice(0, split), value: line.slice(split + 1).trim() }
}

const quoted = (value: string) => `"${value.replace(/["\\]/g, "\\$&")}"`

export function configFor(kind: ServerKind, headers: readonly HeaderLine[]): string {
  const each = (line: (header: HeaderLine) => string) => headers.map(line).join("\n")
  switch (kind) {
    case "nginx":
      return each(({ name, value }) => `add_header ${name} ${quoted(value)} always;`)
    case "apache":
      return each(({ name, value }) => `Header always set ${name} ${quoted(value)}`)
    case "caddy":
      return `header {\n${each(({ name, value }) => `\t${name} ${quoted(value)}`)}\n}`
    case "cloudflare":
      return `/*\n${each(({ name, value }) => `  ${name}: ${value}`)}`
    case "vercel":
      return JSON.stringify(
        {
          headers: [
            {
              source: "/(.*)",
              headers: headers.map(({ name, value }) => ({ key: name, value })),
            },
          ],
        },
        null,
        2
      )
    case "next":
      return [
        "async headers() {",
        "  return [",
        "    {",
        '      source: "/:path*",',
        "      headers: [",
        each(({ name, value }) => `        { key: ${quoted(name)}, value: ${quoted(value)} },`),
        "      ],",
        "    },",
        "  ]",
        "},",
      ].join("\n")
  }
}

// the platform the headers point at, so the right snippet is already open
export function likelyServer(clues: readonly Pick<ServerClue, "name">[]): ServerKind {
  const names = clues.map((clue) => clue.name)
  if (names.includes("Vercel")) return "vercel"
  if (names.includes("Next.js")) return "next"
  if (names.includes("Netlify")) return "cloudflare"
  if (names.includes("Apache")) return "apache"
  if (names.includes("Caddy")) return "caddy"
  if (names.includes("nginx") || names.includes("OpenResty")) return "nginx"
  if (names.includes("Cloudflare")) return "cloudflare"
  return "nginx"
}
