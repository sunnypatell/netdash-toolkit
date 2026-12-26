---
title: Certificates
description: How the live certificate is read, what the website cannot see, and how public certificate logs differ from what a server sends.
---

A browser does not let a page see a certificate, not even its own. [SSL/TLS Checker](/tools/ssl-checker/) gets it another way:

1. A Globalping probe connects to the server and reports the certificate and whether it is trusted. You can ask from one place, or from three to see if they get the same one.
2. If the probe cannot do it, [NetworkCalc](https://networkcalc.com) is asked. It also covers ports that speak TLS but not HTTP, such as 465, 636, 993 and 995. It does not say whether the certificate is trusted, so the page shows that as not checked.
3. In the desktop app, your own device connects. That works for private hosts too.

| Question                                          | Website                      | Desktop app |
| ------------------------------------------------- | ---------------------------- | ----------- |
| Is it valid, trusted and for this name?           | Yes                          | Yes         |
| When does it expire?                              | Yes, for up to 10 hosts      | Yes         |
| Which certificates does the server send with it?  | No                           | Yes         |
| Which TLS versions does the server accept?        | No                           | Yes         |
| Mail, FTP, LDAP and PostgreSQL ports that upgrade | No, but it gives the command | Yes         |

## Issued is not installed

**Issued for this name** lists certificates from the public transparency logs, through Cert Spotter. It shows what authorities have issued, not what a server uses today. A certificate there that you did not ask for is worth a look.

## Checking a file

[Certificate Decoder](/tools/certificate-decoder/) reads certificates, signing requests and keys, and checks whether they match. It works in your browser, and nothing you paste is sent.
