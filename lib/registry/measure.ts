import { Activity, FileText, Globe, Navigation, Scan, Shield } from "lucide-react"
import type { ToolDefinition } from "./types"

export const measureTools: ToolDefinition[] = [
  {
    slug: "ping-traceroute",
    label: "Ping & Traceroute",
    title: "Ping & Traceroute",
    description: "Test network connectivity and trace packet paths to destinations",
    icon: Navigation,
    category: "measure",
    features: ["Connectivity tests", "Path tracing", "Latency measurement"],
    popular: true,
    runtime: {
      offline: false,
      thirdParty: ["the host you enter"],
      desktopOnly: ["real ICMP ping", "system traceroute", "local network interface enumeration"],
    },
    keywords: ["ping", "traceroute", "tracert", "icmp", "path", "mtr"],
  },
  {
    slug: "port-scanner",
    label: "Port Scanner",
    title: "Port Scanner",
    description: "Scan network hosts for open ports and running services",
    icon: Scan,
    category: "measure",
    features: ["Common ports", "Custom ranges", "Port name lookup"],
    runtime: {
      offline: false,
      thirdParty: ["the host you enter"],
      desktopOnly: ["real TCP connect scanning"],
    },
    keywords: ["port", "scan", "service", "open", "tcp", "nmap"],
  },
  {
    slug: "network-tester",
    label: "Network Tester",
    title: "Network Tester",
    description: "Test RTT, throughput, and connectivity to user-defined endpoints",
    icon: Activity,
    category: "measure",
    features: ["RTT measurement", "Throughput tests", "CORS-constrained"],
    popular: true,
    runtime: {
      offline: false,
      thirdParty: [
        "the URL you enter",
        "cloudflare-dns.com",
        "dns.google",
        "dns.quad9.net",
        "doh.opendns.com",
        "dns.adguard-dns.com",
      ],
      // the dns panel is always doh over fetch; the only preload call in this
      // tool is ping, so icmp is the sole desktop-only capability
      desktopOnly: ["real ICMP ping"],
    },
    keywords: ["test", "connectivity", "rtt", "latency", "throughput"],
  },
  {
    slug: "http-headers",
    label: "HTTP Headers",
    title: "HTTP Headers Analyzer",
    description: "Analyze HTTP response headers and security configuration",
    icon: FileText,
    category: "measure",
    features: ["Header analysis", "Security score", "Category sorting"],
    runtime: {
      offline: false,
      thirdParty: ["api.hackertarget.com"],
    },
    keywords: ["http", "headers", "response", "security", "web", "curl"],
  },
  {
    slug: "security-headers",
    label: "Security Headers",
    title: "Security Headers Checker",
    description: "Analyze HTTP security headers and get recommendations",
    icon: Shield,
    category: "measure",
    features: ["HSTS check", "CSP analysis", "Security grade"],
    popular: true,
    runtime: {
      offline: false,
      thirdParty: ["api.hackertarget.com", "observatory-api.mdn.mozilla.net"],
    },
    keywords: ["security", "headers", "hsts", "csp", "xss"],
  },
  {
    slug: "redirect-checker",
    label: "Redirect Checker",
    title: "Redirect Checker",
    description: "Trace HTTP redirect chains and analyze URL redirections",
    icon: Globe,
    category: "measure",
    features: ["Redirect chain", "HTTPS upgrade", "Loop detection"],
    runtime: {
      offline: false,
      thirdParty: ["api.hackertarget.com"],
    },
    keywords: ["redirect", "301", "302", "url", "chain"],
  },
]
