---
title: Tests from probes
description: Who runs the machines behind ping, traceroute, port and header checks, why results are public, and what the hourly limit means.
---

A web page is not allowed to send a ping, open a raw connection or read the headers of another site. On the website, those tests run on [Globalping](https://globalping.io) instead: a network of probes in homes, offices and data centres, hosted by volunteers and run by jsDelivr.

Ping, traceroute, DNS propagation, port checks, HTTP and security headers, redirects and the certificate check all use it. In the desktop app you can run most of them from your own device instead.

## What to know about a result

- **It is measured from the probe, not from you.** A site can be fast from Frankfurt and slow from your home. To test your own connection, use the [speed test](/tools/speed-test/), [Is It Me or the Network?](/tools/network-tester/) or the desktop app.
- **It is public.** Globalping gives each test a page that anyone with the link can open. A header, security or redirect check sends the full web address, not only the host. Do not test private links, or host names that should stay private.
- **Low numbers everywhere usually mean a CDN.** Large sites answer from a server near each probe, so 5 ms from every continent is normal.
- **Silence is not proof.** Some hosts ignore ping and still work. In a traceroute, a router that does not answer is only a problem if every hop after it is silent too.
- **The probe's own network can filter.** Many home providers block port 25, for example, so a mail server can look closed from there.

Private addresses such as `192.168.1.1` cannot be reached from the internet, so the website refuses them. Globalping also refuses hosts on its malware lists.

## Ports

The [Port Scanner](/tools/port-scanner/) on the website tests up to 5 ports, each from two or three countries. It cannot scan a range, because Globalping's terms do not allow scanning with other people's machines. For everything else it shows what Shodan last saw, with the note that Shodan crawls about once a week.

| Result          | What happened                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Open            | The port accepted a connection                                                                                                             |
| Closed          | The connection was turned away at once. Usually the host is up and nothing listens there, but a firewall or a missing route looks the same |
| No answer       | Nothing came back in 5 seconds. Usually a firewall, but a host that is off looks the same                                                  |
| Could not check | The test itself did not run                                                                                                                |

The desktop app scans ranges from your own device.

## The hourly limit

Globalping gives every visitor 250 free tests an hour, counted for your network address. One probe is one test, so a ping from 5 cities uses 5. A name with no IPv4 address is then tested again over IPv6, which can make that 10. The page shows how many are left once you have used some.

With a free Globalping account you can add your own token under **Use your own free Globalping token**. That raises the limit to 500 an hour. The token is stored on your device and is sent only to Globalping. From 22 February 2027, Globalping also needs a token to test any page below a site's front page.

When Globalping cannot do a header or redirect check, NetDash asks [HackerTarget](https://hackertarget.com) and then [da.gd](https://da.gd), and says on the page which one answered.

## Headers and grades

[HTTP Headers](/tools/http-headers/), [Security Headers](/tools/security-headers/) and [Redirect Checker](/tools/redirect-checker/) show what the probe received, for up to 10 redirects. A site can send other headers to other countries or to a signed-in visitor. You can also paste headers you copied yourself, and those are read in your browser.

The security grade uses the scoring of the [MDN HTTP Observatory](https://developer.mozilla.org/en-US/observatory). Where browsers disagree with it, the grade follows the browsers. So it is stricter with headers that protect nobody, such as `Strict-Transport-Security` with `max-age=0` or with a mistake that makes browsers ignore it, `X-Frame-Options: ALLOW-FROM`, and a `frame-ancestors` that allows any site. When a site sends several content security policies, it counts what gets past all of them, as browsers do. Where a policy sets `script-src-elem` or `script-src-attr`, those decide about scripts, also as in browsers. A grade is about headers only. It does not say that a site is safe.
