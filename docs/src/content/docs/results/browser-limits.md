---
title: What a browser cannot do
description: Why some tests on the website run from a probe, which ones need the desktop app, and what still limits a web page.
---

Browsers keep web pages away from the network on purpose, so that a page you open cannot explore your home. NetDash works around some of these limits with public services, and says where a result came from.

| A web page cannot                            | On the website                          | In the desktop app         |
| -------------------------------------------- | --------------------------------------- | -------------------------- |
| Send a ping or trace a route                 | A Globalping probe does it              | Your device does it        |
| Open a connection to any port                | A probe tests named ports               | Your device tests any port |
| Read another site's headers or redirects     | A probe fetches them, or you paste them | Your device fetches them   |
| See a certificate                            | A probe reads it, or you paste it       | Your device reads it       |
| Use your device's DNS resolver directly      | Public resolvers answer over HTTPS      | Your resolver can be asked |
| Reach private addresses                      | Refused, with the reason                | Works                      |
| Read the ARP table, interfaces or open ports | You paste the output of a command       | Reads them                 |
| Find the MTU of a path                       | You get a ping command to run yourself  | Measures it                |

## Limits that remain

- **Content blockers and VPNs.** A blocker can stop requests to a lookup service. The tool then says that the service could not be reached, and you can allow it or try the desktop app.
- **Services that go away.** The tools depend on free public services. When one is down or busy, its part of the page says "Could not check". It is not shown as a clean result.
- **Limits set by the service.** Most services allow a number of requests for each visitor. If you share an address with many people, for example in an office or on a mobile network, others can use it up.
- **Background tabs.** Browsers slow down a tab you are not looking at. The speed test notes it when that happened.
