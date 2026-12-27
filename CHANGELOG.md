# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [4.0.2] - 2026-12-27

two ways to end up without a page are gone, and the site asks its host for less. every tool answers as it did in 4.0.1.

### Fixed

- **an empty page after a quick click.** on a first visit, pointing at a tool and clicking it a moment later could change the address and show nothing
- **a site that would not open** in chromium and safari's engine when the browser's own storage is full or damaged. it now loads from the network, and a browser that was stuck repairs itself within about a day
- **the documentation** shows the current logo in the browser tab
- **sign-in** says when its free daily limit is used up, in place of a general error

### Changed

- **coming back to a page asks for that page and nothing else,** where it could take four requests. icons and the offline worker's own file are kept for months, and the worker still checks once a day whether it has been withdrawn
- **ssl, ping, whois and bandwidth** open sooner, and their second tab appears at once
- **safari** no longer fetches links that scroll under a still pointer, or the same small files again for every page
- **the sitemap** no longer claims that every page changed with each release

## [4.0.1] - 2026-12-27

every tool was compared with an independent reference after 4.0.0, such as the rfcs, vendor documentation, real browsers and other programs, and the wrong answers that turned up were corrected.

### Fixed

- **access lists that could cut you off.** a windows rule that denies icmp no longer blocks ipv6 neighbour discovery. the page says when a rule cannot be written on a platform, and tests replies, dhcp and ipv6 the way that firewall handles them
- **email diagnostics that disagreed with receivers** about dns lookup limits, wildcard keys, special spaces and report addresses. a corrected record keeps every server that could send before
- **pasted lists.** routing table headings, arrows and masks are no longer read as addresses, and a typed range keeps both ends
- **configs that did not do what the page said:** dhcp options for isc, dnsmasq and windows, backup routes on junos, linux and pan-os, and header lines for each web server
- **route lookup** keeps vrfs, routing tables and standby next hops apart
- **checksums and certificates called bad when they are fine,** such as a blake3 or ripemd-160 checksum, or an rsa-pss signature with a second hash
- **json, yaml and data urls** keep comments, tuples, long ids and the last character
- **security headers** combines repeated policies before grading them, and says which browsers obey a header
- **whois dates** written day first, names their owner can still get back, and holder contacts given as a link
- **failed checks counted as results** in the subdomain finder, lookalike domains, blocklist check and dns trace
- **sites with only an ipv6 address** are tested over ipv6
- **links and the search box** open a tool with what you typed. ospf and other routing keys are masked in copied reports
- **reference tables:** missing dhcp options, http status codes and reserved address blocks, and corrected port notes

## [4.0.0] - 2026-12-26

nearly every tool was rebuilt. the ones that used to say "desktop only" now work in the browser, and every answer says where it came from.

### Added

- **15 new tools:** lookup, dns propagation, what is my ip, speed test, subdomain finder, lookalike domains, blocklist check, cve lookup, ioc extractor, email header analyzer, certificate decoder, cidr workbench, dhcp options, dns record builder and packet decoder
- **real network tests in the browser.** ping, traceroute, port checks, live certificates and raw response headers now run from probes around the world, through [globalping](https://globalping.io). results are public to anyone with the link, and each page says so before you run anything
- **one search for everything.** paste an address, domain, network, hash, token, certificate, mail header or packet and get an answer in place, or ask in plain words, like "is this website safe". ctrl k opens it anywhere
- **native networking on the desktop:** icmp ping, an mtr-style traceroute, tcp scans with banners, dns to any server, tls with starttls, whois, path mtu, and this machine's interfaces, router and open ports
- **what each tool sends, on the tool itself.** it names every service it asks and when, and the ones that send nothing say that too
- **why mail lands in spam:** email diagnostics reads spf, dkim and dmarc together and says which one to fix first
- **reminders before a certificate runs out,** as a calendar file
- **dns record types** caa, ds, dnskey, https, svcb, tlsa, naptr and sshfp, read field by field
- **pins, recent tools, copy link and reset** on every tool, with the inputs kept in the link. secrets never are
- **terms, privacy, acceptable use and credits** pages, and a documentation site at `/docs`
- **use without a connection:** pages you have opened keep working offline
- **sign-in on the desktop,** with an email address, so projects sync there too
- **linux arm64 and windows arm64 builds**

### Changed

- **a new design**, built on black and white with colour kept for data, in light and dark, and usable with a keyboard, a screen reader or a phone
- **each answer comes first**, in one sentence, with the evidence under it and the next step after that
- **every tool has its own page** at `/tools/<slug>/`. old links redirect
- **projects** keep a result from most tools. planners open it again with the same inputs, and lookups, scans and tests keep a dated report. projects export and import as one file
- **the desktop app is sandboxed** and serves its pages from its own `app://` address in place of a local port. projects saved on this device move over on the first start
- **results stay** for a while when you go back to a tool, and when you switch between its tabs
- **faster pages:** a first visit needs a third of the requests, and a link fetches its page only when you mean to click it
- next.js 16, react 19.3 and electron 45

### Fixed

- **projects that lost work.** a deleted project could come back, a save made on a second device could be overwritten, and items could be lost when two edits crossed
- **results that were made up.** the port scanner guessed, traceroute showed five fixed hops, and the mtu calculator subtracted the wrong header
- **wrong answers in address math:** the mask of a /0, summaries that dropped ranges, fractional prefixes, and addresses classed by their network
- **configs that routers rejected** in the ospf, eigrp, vlan and access list generators, and access lists that permitted more than the rules said
- **vendor output that did not parse** from aruba, juniper, fortigate, hp and mikrotik
- **messages that never appeared** after copying, saving or a failure

### Removed

- the network analyzer, whose numbers were random
- the cors proxies that lookups used to pass through. requests now go straight to the service that answers

### Security

- shared projects are checked by the database rules, field by field, and nobody can list accounts
- a content security policy on the site and in the desktop app, and a test that fails when a tool asks a service the privacy page does not name

## [3.0.1] - 2026-06-11

### Added

- **supply-chain hardened release pipeline** - releases now ship slsa build level 3 provenance (`.intoto.jsonl`), github artifact attestations, a cyclonedx sbom, and `checksums.txt`; release notes automatically include checksums, verification commands, and per-platform install notes
- **openssf scorecard, dependency review, and workflow lint (actionlint + zizmor)** workflows; codeql now also scans the github actions workflows themselves
- **electron packaging smoke test in ci** - every push/pr packs the linux app, so packaging breakage is caught before release time
- **grouped monthly dependabot** - one rolled-up pr per ecosystem per month (max 2 open total), 7-day cooldown on npm bumps
- **repository rulesets as code** (`.github/rulesets/`) - main branch and release tags protected against deletion/force-push

### Changed

- **all github actions pinned to commit shas** with version comments (firebase action was unpinned `@master`)
- **release artifacts renamed** from `NetDash.Toolkit-*` to `NetDash-Toolkit-*` - github's space-to-dot filename mangling would break provenance verification, and the windows nsis/portable targets previously collided on the same filename (only one ever made it to the release); installers now ship as `-setup.exe`, portable as `-portable.exe`
- **homebrew cask job rewritten** - dmg hashes flow from the publish job's outputs instead of re-downloading assets after a `sleep 30`; install instructions now recommend `--no-quarantine`
- **pnpm version pinned** via the `packageManager` field (single source of truth for local dev + ci)
- **security policy corrected** - supported-versions table updated to 3.x, telemetry/sandboxing claims now match the actual code, added release-verification instructions

### Removed

- **package-lock.json** - this is a pnpm repo; the stray npm lockfile is now gitignored

## [3.0.0] - 2026-01-19

### Added

- **24 new networking tools** - massive expansion of the toolkit:
  - **converters**: ip address converter (binary/hex/decimal/ipv6-mapped), data unit converter, subnet mask converter, mac formatter
  - **calculators**: bandwidth calculator, network calculator (latency/throughput/ip math), uptime calculator
  - **generators**: random ip/mac/ipv6 generator, wifi qr generator enhancements
  - **diagnostics**: ssl/tls checker, whois lookup, email diagnostics (spf/dkim/dmarc), redirect checker, http headers analyzer
  - **utilities**: ip range enumerator, url encoder/decoder, regex tester, json formatter, base64 encoder, lorem ipsum generator, cron parser, timestamp converter, hash generator (sha-1/256/384/512; web crypto registers no md5), jwt decoder, password generator, user agent parser
  - **reference pages**: port reference, cidr reference, protocol reference, ipv6 reference, common subnets
- **centralized tool registry** - new `lib/tool-registry.ts` for unified tool management with metadata, categories, and search
- **reusable copybutton component** - consistent copy-to-clipboard with visual checkmark feedback across all tools
- **cors proxy fallback** - tools that fetch external resources now fallback to proxy when direct requests fail

### Changed

- **unified dashboard** - tools now dynamically rendered from centralized registry
- **sidebar starts collapsed** - cleaner default ui on desktop
- **improved tool organization** - tools grouped by category in navigation

### Fixed

- **copy button feedback** - all copy buttons now show checkmark confirmation
- **project deletion** - fixed type mismatch in deleteProject return type
- **cors handling** - ssl checker, whois lookup, and email diagnostics now work in browser mode

### Technical

- added tool registry pattern for scalable tool management
- refactored 13+ tools to use shared copybutton component
- removed redundant toast notifications from copy operations
- improved type safety in project context

## [2.7.0] - 2026-01-17

### Added

- **9 new networking tools**: data unit converter, uptime calculator, mac formatter, network calculator, subnet mask converter, port reference, cidr reference, protocol reference, ipv6 reference
- **cors proxy fallback** - improved browser compatibility for external api requests

### Fixed

- sidebar now starts collapsed by default

## [2.6.0] - 2026-01-16

### Added

- **project sharing** - share projects with other users via email with permission levels (view/edit/admin)
- **in-app account management** - update display name, photo url, email, and password directly in the app
- **shared projects tab** - view and manage projects shared with you by other users
- **real-time sync for shared projects** - changes sync instantly between collaborators

### Changed

- **ci workflow split** - separate github actions jobs for format, lint, typecheck, and build for better visibility
- **user menu improvements** - shows shared project count badge, replaced external firebase console link with in-app settings

### Technical

- added `types/sharing.ts` with permission types and share interfaces
- added `lib/sharing.ts` with sharing service functions (shareProject, unshareProject, findUserByEmail)
- added `projectShares` and `userIndex` firestore collections for efficient sharing queries
- updated firestore security rules for collaborative access control
- added `ShareProjectDialog` and `AccountSettingsDialog` components

## [2.5.0] - 2026-01-15

### Added

- **cloud sync** - sync projects across devices with firebase
- **user authentication** - sign in with google or email/password
- **google one tap sign-in** - quick authentication with one tap

### Fixed

- dark theme styling for wireless channel overview
- settings menu dark theme colors
- one tap only shows when user is not signed in

## [2.4.0] - 2026-01-14

### Added

- github actions ci/cd workflows for automated testing and releases
- eslint and prettier configuration for code quality
- contributing guidelines and code of conduct
- dependabot for automated dependency updates

## [1.0.0] - 2024-01-12

### Added

- **Subnet Calculator** - IPv4/IPv6 subnetting with CIDR notation and RFC3021 support
- **VLSM Planner** - Variable Length Subnet Masking with optimal allocation algorithms
- **VLAN Manager** - VLAN configuration templates for Cisco IOS and Aruba CX
- **Routing Tools** - OSPF, EIGRP and static route configuration builders, plus an administrative-distance reference table that includes BGP
- **Wireless Tools** - WiFi channel planning, signal strength analysis, interference detection
- **ACL Generator** - access control list generation for Cisco IOS, Juniper JunOS and Palo Alto PAN-OS, with rule validation
- **Conflict Checker** - IP and MAC address conflict detection from ARP tables
- **Network Tester** - RTT measurements, throughput testing, and latency analysis
- **DNS Tools** - DNS-over-HTTPS queries with multiple resolver support
- **MTU Calculator** - Protocol overhead analysis for optimal MTU configuration
- **IPv6 Tools** - EUI-64 generation, link-local addresses, solicited-node multicast
- **OUI Lookup** - MAC address vendor identification
- **Port Scanner** - TCP connect scanning (Electron only); port names come from a static table, never a banner read off the wire
- **Ping & Traceroute** - ICMP diagnostics (Electron only)
- Electron desktop app for Windows, macOS, and Linux
- Dark/light theme support with system preference detection
- Responsive design for mobile and tablet devices
- calculations run client-side with no backend; the tools that must query the network name their upstream host before sending

[Unreleased]: https://github.com/sunnypatell/netdash-toolkit/compare/v4.0.1...HEAD
[4.0.1]: https://github.com/sunnypatell/netdash-toolkit/compare/v4.0.0...v4.0.1
[4.0.0]: https://github.com/sunnypatell/netdash-toolkit/compare/v3.0.1...v4.0.0
[3.0.1]: https://github.com/sunnypatell/netdash-toolkit/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/sunnypatell/netdash-toolkit/compare/v2.7.0...v3.0.0
[2.7.0]: https://github.com/sunnypatell/netdash-toolkit/compare/v2.6.0...v2.7.0
[2.6.0]: https://github.com/sunnypatell/netdash-toolkit/compare/v2.5.0...v2.6.0
[2.5.0]: https://github.com/sunnypatell/netdash-toolkit/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/sunnypatell/netdash-toolkit/compare/v1.0.0...v2.4.0
[1.0.0]: https://github.com/sunnypatell/netdash-toolkit/releases/tag/v1.0.0
