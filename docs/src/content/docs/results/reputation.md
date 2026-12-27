---
title: Reputation and blocklists
description: How blocklist results are checked, why a failed check is not a clean result, and what an abuse report does and does not prove.
---

## How a blocklist is checked

Blocklists answer over DNS. A listed address gets an answer, and one that is not listed gets none. The trouble is that a list which refuses to talk to a public resolver looks exactly like a clean result.

So [Blocklist Check](/tools/blocklist-check/) tests the list first. [RFC 5782](https://www.rfc-editor.org/rfc/rfc5782.html#section-5) has every list keep one test entry that is always listed and one that never is. A list counts only when both come back right, through the same resolver and at the same time as your lookup.

| Shown           | Meaning                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| Listed          | The list passed its test, and has an entry for this address or domain                                      |
| Not listed      | The list passed its test, and has no entry                                                                 |
| Could not check | The list refused, did not answer or failed its own test. It may or may not have an entry, so ask it itself |

## Spamhaus

Spamhaus does not answer public resolvers, so a web page cannot get a true answer from it. The website links to [Spamhaus's own check](https://check.spamhaus.org/) instead. The desktop app asks through the resolver of your network, which works on most home and office connections.

## What a listing means

Each list has its own rules. Some list addresses that sent spam, others list whole ranges of home connections that should not send mail directly. An entry can also just name a kind of service, such as throwaway mail. A listing says that mail from an address may be refused. It does not prove that someone did wrong, and a clean result does not prove that an address is safe.

To get off a list, use the operator's own page. NetDash cannot remove an entry.

## Abuse reports and exposure

[Lookup](/tools/lookup/) also shows reports about an address:

- **SANS ISC DShield** counts firewall reports from volunteers. It covers IPv4 only.
- **StopForumSpam** counts spam on forums and in comments.
- **Tor** says whether an address is a relay or an exit, and when it last ran if it stopped within the past week.
- **Shodan InternetDB** lists the open ports and known vulnerabilities from a weekly crawl. The vulnerabilities are guessed from version numbers, so a patched server can still have some against its name.

Addresses change hands. A report from last month can be about someone else. When a source does not reply, that section says "Could not check", and the rest of the page still stands.

## Location

The place shown for an address comes from the GeoLite database and is an estimate. The country is usually right, the city often is not.
