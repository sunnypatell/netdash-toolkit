// @ts-check
import { defineConfig } from "astro/config"
import starlight from "@astrojs/starlight"
import { categories, tools } from "./scripts/read-registry.mjs"

// pages of the first version of these docs. astro puts `base` in front of the old path only
const MOVED = {
  "getting-started": "getting-started/introduction",
  "getting-started/browser-versus-desktop": "getting-started/introduction",
  "getting-started/quick-start": "getting-started/using-the-tools",
  diagnostics: "results/probes",
  "diagnostics/browser-limits": "results/browser-limits",
  "diagnostics/desktop-capabilities": "getting-started/introduction",
  "diagnostics/dns-over-https": "results/dns",
  "diagnostics/address-math": "results/address-math",
  privacy: "privacy/what-leaves-your-device",
  "self-hosting": "self-hosting/local-development",
  contributing: "contributing/repository-layout",
  "tools/calculators": "tools",
  "tools/ip-tools": "tools/addressing",
  "tools/network": "tools/design",
  "tools/diagnostics": "tools/investigate",
  "tools/generators": "tools",
  "tools/devtools": "tools/developer",
}

export default defineConfig({
  site: "https://netdash-toolkit.vercel.app",
  base: "/docs",
  // it asked for every link the pointer passed, and the click then asked again
  prefetch: false,
  redirects: Object.fromEntries(
    Object.entries(MOVED).map(([from, to]) => [`/${from}`, `/docs/${to}/`])
  ),
  integrations: [
    starlight({
      title: "NetDash Toolkit",
      description: `Documentation for NetDash Toolkit: ${tools.length} network and OSINT tools that run in your browser and as a desktop app.`,
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/sunnypatell/netdash-toolkit",
        },
        {
          // relative, because the desktop app serves this same build offline
          icon: "external",
          label: "Open the app",
          href: "/",
        },
      ],
      customCss: ["./src/styles/custom.css"],
      routeMiddleware: "./src/icon.ts",
      editLink: {
        baseUrl: "https://github.com/sunnypatell/netdash-toolkit/edit/main/docs/",
      },
      head: [
        {
          // the site title otherwise links to /docs/ and traps you inside the docs
          tag: "script",
          content:
            "document.addEventListener('DOMContentLoaded',function(){var a=document.querySelector('.site-title');if(a)a.href='/';});",
        },
        {
          // starts on the press of a link, and the page that opens is the one it fetched
          tag: "script",
          attrs: { type: "speculationrules" },
          content: JSON.stringify({
            prefetch: [{ where: { href_matches: "/docs/*" }, eagerness: "conservative" }],
          }),
        },
      ],
      sidebar: [
        {
          label: "Getting started",
          items: ["getting-started/introduction", "getting-started/using-the-tools"],
        },
        {
          label: "Tools",
          items: ["tools", ...categories.map(({ id, label }) => ({ label, slug: `tools/${id}` }))],
        },
        {
          label: "How results are made",
          items: [
            "results/probes",
            "results/dns",
            "results/reputation",
            "results/certificates",
            "results/speed-test",
            "results/browser-limits",
            "results/address-math",
          ],
        },
        {
          label: "Privacy",
          items: ["privacy/what-leaves-your-device", "privacy/accounts-and-projects"],
        },
        {
          label: "Build it yourself",
          items: [
            "self-hosting/local-development",
            "self-hosting/desktop-build",
            "self-hosting/releases",
          ],
        },
        {
          label: "Contributing",
          items: [
            "contributing/repository-layout",
            "contributing/tests-and-gates",
            "contributing/conventions",
          ],
        },
        { label: "Accessibility", items: ["accessibility-conformance"] },
      ],
      lastUpdated: true,
      pagination: true,
    }),
  ],
})
