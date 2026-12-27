---
title: DNS answers
description: Which resolvers answer a lookup, what the DNSSEC states mean, and why two places can see different records.
---

## Who answers

NetDash asks public resolvers over HTTPS, which a browser is allowed to do. An ordinary lookup goes to Cloudflare. Google is asked when Cloudflare does not reply or reports a failure. An answer can be up to a minute old, because the page keeps it that long.

To compare, there are six resolvers that accept questions from a web page:

| Resolver        | Address           |
| --------------- | ----------------- |
| Cloudflare      | `1.1.1.1`         |
| Google          | `8.8.8.8`         |
| DNS.SB          | `185.222.222.222` |
| Control D       | `76.76.2.0`       |
| DNS4EU          | `86.54.11.100`    |
| IIJ, from Japan | HTTPS only        |

None of them blocks ads or malware: for Control D and DNS4EU, NetDash uses the unfiltered service. Quad9, OpenDNS and AdGuard do not accept questions from a web page, so only the desktop app can ask them. It can also ask the resolver your device uses, which is the one to check when a name works for others and not for you.

## No answer is also an answer

- **The name does not exist** (`NXDOMAIN`). Nothing by that name, of any type.
- **No records of this type.** The name exists, but has no `MX`, for example.
- **The lookup failed** (`SERVFAIL`). The domain's name servers did not answer properly, or DNSSEC is broken. If the resolver gives a reason, it is shown.

## DNSSEC

| Shown                   | Meaning                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Signed and valid        | The resolver checked the signatures and they are correct                                                                    |
| Not signed              | The domain does not use DNSSEC. Common, and not an error                                                                    |
| Signed, but not linked  | The domain has keys, but the registry has no DS record for them, so nobody checks                                           |
| Signed, not confirmed   | The resolver did not say that it checked                                                                                    |
| Broken                  | The signatures do not check out. Resolvers that validate refuse the name, so it is down for many people                     |
| Broken behind the alias | The name is an alias, and the signatures fail in the zone it leads to. If that is another domain, only its owner can fix it |

The resolver does the checking, and NetDash reports its verdict, with its reason if it gives one.

## Propagation

[DNS Propagation](/tools/dns-propagation/) asks home networks in 20 countries and the six public resolvers, then compares every answer with the domain's own name servers. A place with the old answer keeps it until its time to live runs out, and the page shows how long that is.

Different answers are not always a problem. Large sites send each region to a nearby server on purpose, and the page says so when it looks like that.

## Trace

A trace follows a name from the root servers down to the servers that hold it. On the website a Globalping probe does this, and in the desktop app your own device does. It stops where a server refuses, fails or points back up the tree. That says nothing about the record itself. A server that points back up the tree does not hold the domain. One that refuses or fails may only be unable to answer for this record type, and still answer for others.
