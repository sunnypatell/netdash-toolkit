# Security Policy

## Supported Versions

Only the latest release gets security fixes. The web app at [netdash-toolkit.vercel.app](https://netdash-toolkit.vercel.app) is always the latest release.

## Reporting a Vulnerability

Please report it privately, not in a public issue: open a [private security advisory](https://github.com/sunnypatell/netdash-toolkit/security/advisories/new).

Questions about your own data go the same way: start the title with "Privacy". The [privacy page](https://netdash-toolkit.vercel.app/legal/privacy/) says what is stored and how to delete it yourself.

Useful things to include:

- what an attacker could do with it
- the tool or feature, and whether it is the web app or the desktop app
- steps to reproduce, or a proof of concept
- a suggested fix, if you have one

NetDash Toolkit is a student project that one person maintains in their spare time, so there is no guaranteed response time. I read every report, fix what I can confirm and credit you in the advisory if you want that.

### Good-faith research

Test only against your own installation, your own account and hosts you are allowed to test. Don't access other people's data, and don't degrade the site or the free services it relies on. If you stay within that and give me a reasonable chance to fix the issue before you publish it, I won't take legal action over your research. I can't speak for the third-party services the app contacts.

### Out of scope

- vulnerabilities in a dependency with no effect on this app (report those upstream)
- denial of service by sheer volume, social engineering and physical attacks
- anything already fixed in the latest release

## Verifying Releases

Every release is built on GitHub-hosted runners and ships with:

- `checksums.txt`: SHA-256 digests of every asset (`sha256sum -c checksums.txt --ignore-missing`)
- `netdash-toolkit-<tag>.intoto.jsonl`: [SLSA Build Level 3](https://slsa.dev/spec/v1.0/levels) provenance, which [slsa-verifier](https://github.com/slsa-framework/slsa-verifier) can check offline
- [GitHub artifact attestations](https://github.com/sunnypatell/netdash-toolkit/attestations): `gh attestation verify <file> --repo sunnypatell/netdash-toolkit`
- a CycloneDX SBOM of the exact dependencies in the release

The notes of each release include commands you can paste.

## How the App Is Built

- **There is no NetDash server.** The web app is a set of static files. Calculators, decoders and parsers run on your device and send nothing. A tool that needs the network calls a public service straight from your browser, or uses your own computer's network in the desktop app.
- **The desktop window is isolated.** It runs with `nodeIntegration` off, `contextIsolation` on and the sandbox on. A small preload bridge is its only way to the system, and the main process checks every argument again. System commands take an argument list and never pass through a shell.
- **Analytics are limited to the website.** It uses Vercel Analytics for anonymous page counts, without anything you typed, and not at all when the browser sends Do Not Track or Global Privacy Control. The desktop app has none, and asks GitHub for a newer version only when you choose "check for updates".
- **An account is optional.** Signing in stores your projects in Firebase. Firestore rules limit each project to its owner and the people it is shared with, and emulator tests cover them on every change.
- **The supply chain is pinned.** Workflow actions are pinned to commit SHAs, and CodeQL, OpenSSF Scorecard, zizmor and dependency review run on changes.

## Content Security Policy

Both builds send the same policy. The web build gets it from `vercel.json`, and the desktop build adds it to every response it serves itself.

```
default-src 'self';
script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://apis.google.com https://accounts.google.com;
style-src 'self' 'unsafe-inline' https://accounts.google.com;
img-src 'self' data: https:;
font-src 'self' data:;
connect-src 'self' https: http:;
frame-src https://*.firebaseapp.com https://accounts.google.com;
worker-src 'self' blob:;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

It blocks plugins, base-tag hijacking, framing by other sites, form posts to other origins, `eval`, and scripts from anywhere except this site and Google's sign-in.

Three directives are looser than I would like:

- **`script-src` allows inline scripts.** A static export inlines its hydration data and has no server to issue a nonce. `'wasm-unsafe-eval'` lets WebAssembly compile and does not allow `eval`.
- **`connect-src` allows any `http:` or `https:` origin.** Domain lookups go to whichever registry and registrar hold the domain, and Is It Me or the Network? tests a site you name. No fixed list can cover those.
- **`img-src` allows any `https:` origin.** Profile photos and BIMI logos can be on any host.

## What the App Contacts

These are all the fixed outside services, and what each one learns besides your IP address. Every tool also names the ones it uses.

<!-- egress:app:start -->

| host                              | who runs it                     | what it receives                                                                                                              |
| --------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `cloudflare-dns.com`              | Cloudflare DNS                  | the names and addresses you look up                                                                                           |
| `dns.google`                      | Google Public DNS               | the names and addresses you look up                                                                                           |
| `doh.dns.sb`                      | DNS.SB                          | the name and record type you look up                                                                                          |
| `freedns.controld.com`            | Control D                       | the name and record type you look up                                                                                          |
| `unfiltered.joindns4.eu`          | DNS4EU                          | the name and record type you look up                                                                                          |
| `public.dns.iij.jp`               | IIJ Public DNS                  | the name and record type you look up                                                                                          |
| `1.1.1.1`                         | Cloudflare DNS by address       | a lookup of example.com                                                                                                       |
| `8.8.8.8`                         | Google Public DNS by address    | a lookup of example.com                                                                                                       |
| `api.globalping.io`               | Globalping                      | the host you test, or the full web address in a header or redirect check; results are public, and Globalping may publish them |
| `stat.ripe.net`                   | RIPEstat                        | the address, prefix or AS number you look up                                                                                  |
| `rpki-validator.ripe.net`         | RIPE NCC Routinator             | an AS number and a prefix                                                                                                     |
| `api.bgpkit.com`                  | BGPKIT                          | the AS number you look up                                                                                                     |
| `www.peeringdb.com`               | PeeringDB                       | the AS number you look up                                                                                                     |
| `get.geojs.io`                    | GeoJS                           | the address you look up, or your own on What Is My IP                                                                         |
| `api.country.is`                  | country.is                      | the address you look up                                                                                                       |
| `internetdb.shodan.io`            | Shodan InternetDB               | the public address you look up                                                                                                |
| `isc.sans.edu`                    | SANS ISC DShield                | the IPv4 address you look up                                                                                                  |
| `api.stopforumspam.org`           | StopForumSpam                   | the address you look up                                                                                                       |
| `onionoo.torproject.org`          | Tor Onionoo                     | the address you look up                                                                                                       |
| `rdap.arin.net`                   | ARIN                            | the address, prefix or AS number you look up                                                                                  |
| `rdap.db.ripe.net`                | RIPE NCC                        | the address, prefix or AS number you look up                                                                                  |
| `rdap.apnic.net`                  | APNIC                           | the address, prefix or AS number you look up                                                                                  |
| `rdap.lacnic.net`                 | LACNIC                          | the address, prefix or AS number you look up                                                                                  |
| `rdap.afrinic.net`                | AFRINIC                         | the address, prefix or AS number you look up                                                                                  |
| `data.iana.org`                   | IANA                            | nothing you type                                                                                                              |
| `who-dat.as93.net`                | who-dat                         | the domain you look up                                                                                                        |
| `da.gd`                           | da.gd                           | the domain or address you look up, or the full web address in a header or redirect check                                      |
| `api.certspotter.com`             | Cert Spotter                    | the domain you look up                                                                                                        |
| `crt.sh`                          | crt.sh                          | the domain you look up                                                                                                        |
| `ip.thc.org`                      | THC IP lookup                   | the domain you look up                                                                                                        |
| `anubisdb.com`                    | AnubisDB                        | the domain you look up                                                                                                        |
| `api.hackertarget.com`            | HackerTarget                    | the domain or address you look up, or the full web address in a header or redirect check                                      |
| `networkcalc.com`                 | NetworkCalc                     | the host and port you check                                                                                                   |
| `observatory-api.mdn.mozilla.net` | MDN HTTP Observatory            | the host name you check; Mozilla keeps the result public                                                                      |
| `archive.org`                     | Internet Archive                | the host name you look up                                                                                                     |
| `tranco-list.eu`                  | Tranco                          | the domain you look up                                                                                                        |
| `services.nvd.nist.gov`           | National Vulnerability Database | the CVE id or product you look up                                                                                             |
| `cveawg.mitre.org`                | CVE Program                     | the CVE id you look up                                                                                                        |
| `cve.circl.lu`                    | CIRCL                           | the CVE id you look up                                                                                                        |
| `api.first.org`                   | FIRST EPSS                      | CVE ids, never the address they were found on                                                                                 |
| `raw.githubusercontent.com`       | GitHub                          | nothing you type                                                                                                              |
| `speed.cloudflare.com`            | Cloudflare speed endpoints      | test traffic from your connection                                                                                             |
| `stun.cloudflare.com`             | Cloudflare STUN                 | nothing you type                                                                                                              |
| `api.ipify.org`                   | ipify                           | nothing you type                                                                                                              |
| `api6.ipify.org`                  | ipify                           | nothing you type                                                                                                              |
| `ipv4.icanhazip.com`              | icanhazip                       | nothing you type                                                                                                              |
| `ipv6.icanhazip.com`              | icanhazip                       | nothing you type                                                                                                              |
| `www.gstatic.com`                 | Google static files             | nothing you type                                                                                                              |
| `www.fastly.com`                  | Fastly                          | nothing you type                                                                                                              |
| `www.wikipedia.org`               | Wikipedia                       | nothing you type                                                                                                              |

<!-- egress:app:end -->

Some hosts depend on what you look up: the registry and registrar of a domain, the national registry of an address or AS number, a site you enter in Is It Me or the Network?, and the host of a domain's BIMI logo if you choose to show it.

The desktop app also reaches the hosts you name directly, the root and registry name servers when you trace a delegation, IANA's WHOIS server and the registry and registrar it leads to for WHOIS, and Team Cymru, through your DNS server, for the network of each router on a traceroute.

Signing in adds Google's sign-in and the Firebase hosts:

<!-- egress:sdk:start -->

`identitytoolkit.googleapis.com`, `securetoken.googleapis.com`, `firestore.googleapis.com`

<!-- egress:sdk:end -->

`tests/unit/csp.test.ts` compares this table with the source on every CI run. It fails if the code contacts a host that is not listed here, or if a listed host is no longer used.
