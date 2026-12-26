<img src="public/favicon.svg" alt="" width="56" height="56" />

# NetDash Toolkit

63 free tools for working with networks: look up an address or a domain, ping from cities around the world, check a certificate, plan subnets, decode a packet. It runs in your browser with no account, and as a desktop app that can also test your own network.

**[Open the app](https://netdash-toolkit.vercel.app)** · [Docs](https://netdash-toolkit.vercel.app/docs/) · [Download for desktop](https://github.com/sunnypatell/netdash-toolkit/releases/latest)

[![CI](https://img.shields.io/github/actions/workflow/status/sunnypatell/netdash-toolkit/ci.yml?branch=main&label=CI)](https://github.com/sunnypatell/netdash-toolkit/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/sunnypatell/netdash-toolkit?label=release)](https://github.com/sunnypatell/netdash-toolkit/releases/latest)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/sunnypatell/netdash-toolkit/badge)](https://scorecard.dev/viewer/?uri=github.com/sunnypatell/netdash-toolkit)

## Tools

| Category          | Tools | For example                                                      |
| ----------------- | ----- | ---------------------------------------------------------------- |
| Investigate       | 11    | IP and domain lookup, DNS, WHOIS, certificates, blocklists, CVEs |
| Measure           | 9     | Ping and traceroute, DNS propagation, speed test, port check     |
| Addressing        | 10    | Subnet calculator, VLSM planner, CIDR workbench, IPv6 tools      |
| Design and config | 13    | VLANs, routing, access lists, MTU, cabling, Wi-Fi                |
| Reference         | 6     | Ports, protocols, MAC vendors, CIDR                              |
| Developer         | 14    | Hashes, JWT, regex, JSON, cron, packet decoder                   |

Paste anything into the search box, such as an address, a certificate or a `dig` command, and it offers the tools that fit. A result can be shared as a link, saved to a project or exported.

## Free and private

NetDash has no server of its own. 44 of the 63 tools do all their work on your device. The other 19 networked tools ask a public service directly from your browser, and say which one under their title. Pings, traceroutes and similar tests on the website run on [Globalping](https://globalping.io), a network of volunteer probes, and their results are public.

[What leaves your device](https://netdash-toolkit.vercel.app/docs/privacy/what-leaves-your-device/) lists every service and what it receives. Signing in is optional and only syncs saved projects.

## Desktop app

The app has the same tools and uses your own connection for more of them: ping and traceroute to private addresses, port ranges, your own DNS resolver, whole certificate chains, and this machine's interfaces and ARP table.

Get it for Windows, macOS 13 or later and Linux, on x64 or arm64, from the [latest release](https://github.com/sunnypatell/netdash-toolkit/releases/latest). Or with Homebrew on a Mac:

```bash
brew tap sunnypatell/netdash https://github.com/sunnypatell/netdash-toolkit
brew install --cask sunnypatell/netdash/netdash
```

The files are not signed by Apple or Microsoft, because both charge for it. Your system warns you the first time:

- **Windows:** choose **More info**, then **Run anyway**.
- **macOS:** open **System Settings > Privacy & Security** and choose **Open Anyway**, or run `xattr -cr "/Applications/NetDash Toolkit.app"`.

Every release has checksums and build provenance. [Install and check a release](https://netdash-toolkit.vercel.app/docs/self-hosting/releases/) shows how to use them.

## Develop

You need Node.js 22.23.4 or later and pnpm 12.

```bash
git clone https://github.com/sunnypatell/netdash-toolkit.git
cd netdash-toolkit
pnpm install
pnpm dev             # http://localhost:3000
pnpm validate        # formatting, lint, types and tests, as in CI
pnpm build           # docs and app, as static files in out/
pnpm electron:dev    # the desktop app
pnpm electron:pack   # pack the desktop app, then start it with pnpm electron:smoke
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the other commands, and the docs cover [hosting it yourself](https://netdash-toolkit.vercel.app/docs/self-hosting/local-development/) and [adding a tool](https://netdash-toolkit.vercel.app/docs/contributing/repository-layout/). Report a security problem [privately](.github/SECURITY.md).

## Credits

The answers come from the work of others. Thanks to [Globalping](https://globalping.io) by jsDelivr, [RIPEstat](https://stat.ripe.net) and the RIPE NCC, [ARIN](https://www.arin.net), [BGPKIT](https://bgpkit.com), [PeeringDB](https://www.peeringdb.com), [Shodan](https://internetdb.shodan.io/docs), the [SANS Internet Storm Center](https://isc.sans.edu) (CC BY-NC-SA 4.0), [StopForumSpam](https://www.stopforumspam.com), the [Tor Project](https://www.torproject.org), [Mozilla](https://developer.mozilla.org/en-US/observatory), [Tranco](https://tranco-list.eu), the [CVE Program](https://www.cve.org), [CIRCL](https://cve.circl.lu), [EPSS](https://www.first.org/epss/) by FIRST and the [CISA list of exploited vulnerabilities](https://www.cisa.gov/known-exploited-vulnerabilities-catalog).

This product includes GeoLite data created by MaxMind, available from [maxmind.com](https://www.maxmind.com). This product uses the NVD API but is not endorsed or certified by the NVD.

Some of these services are free for non-commercial use only. The [credits page](https://netdash-toolkit.vercel.app/legal/credits/) has the full list and the notices they ask for.

## License

[MIT](LICENSE). NetDash Toolkit is an independent student project, provided as is: see the [terms](https://netdash-toolkit.vercel.app/legal/terms/) and the [privacy page](https://netdash-toolkit.vercel.app/legal/privacy/).
