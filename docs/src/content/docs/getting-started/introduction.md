---
title: What NetDash Toolkit is
description: What NetDash Toolkit does, how it works without a server, and what the desktop app can do that the website cannot.
---

NetDash Toolkit is a set of 63 tools for looking up, testing and planning networks. It is free, has no ads and needs no account. It is an independent student project, provided as is: the [terms](/legal/terms/) say what that means.

## How it works

The website is a set of static pages. There is no NetDash server that receives what you type.

- 44 of the 63 tools do all their work in your browser: calculators, converters, config generators, decoders and references.
- The 19 networked tools ask a public service directly. Each one says which under its title. The [full list](/docs/privacy/what-leaves-your-device/#every-service) says what every service receives.

A browser cannot send a ping or read another site's certificate. For those tests, the website asks [Globalping](https://globalping.io), a network of probes run by volunteers. [Probes](/docs/results/probes/) explains what that changes about a result.

## Website or desktop app

Both have the same tools. The website needs no install. The desktop app can use your own connection, so it also reaches private addresses and the machine it runs on.

| Task                  | Website                                           | The desktop app adds                                                           |
| --------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------ |
| Ping and traceroute   | From probes in the places you choose              | From this device, also to private addresses                                    |
| Port checks           | Up to 5 ports, from 2 or 3 countries              | Port ranges, from this device, also on private addresses                       |
| DNS lookups           | Cloudflare, Google and four more public resolvers | This device's resolver, Quad9, OpenDNS and AdGuard                             |
| Certificates          | The server's own certificate, read by a probe     | The whole chain, the TLS versions a server accepts, and mail or database ports |
| Headers and redirects | Fetched by a probe in the country you choose      | Fetched by this device, also from private sites                                |
| Blocklists            | The lists that answer public resolvers            | Spamhaus, through your own resolver                                            |
| MTU of a path         | Calculated                                        | Measured                                                                       |
| This machine          | Your public address                               | Local addresses, router, DNS servers, ARP table and open ports                 |
| Without a connection  | Pages you have opened before                      | Every page, and these docs                                                     |

The app is for Windows, macOS 13 or later and Linux, on x64 and arm64. Get it from the [latest release](https://github.com/sunnypatell/netdash-toolkit/releases/latest). The installers are not signed by Apple or Microsoft, so your system asks you to confirm the first time. [Releases](/docs/self-hosting/releases/) has the steps and shows how to check a download.

## Only test what you may test

Ping, port, header and certificate checks send traffic to the host you name. Use them on systems you own or have permission to test. The [acceptable use](/legal/acceptable-use/) page has the details.
