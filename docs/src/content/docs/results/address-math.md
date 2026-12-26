---
title: Address math
description: The rules behind the subnet, IPv6 and MTU answers, with examples you can check by hand.
---

## IPv4 subnets

The network address is the address with all host bits set to zero. The broadcast address has them all set to one.

```text
192.168.1.130/26
netmask     255.255.255.192
wildcard    0.0.0.63
network     192.168.1.128
broadcast   192.168.1.191
hosts       192.168.1.129 to 192.168.1.190, which is 2^6 - 2 = 62
```

Two prefix lengths do not follow the "minus 2":

- **/31** has 2 usable addresses. A link between two routers needs no broadcast ([RFC 3021](https://www.rfc-editor.org/rfc/rfc3021.html#section-2.1)).
- **/32** is a single address.

Cloud providers keep some addresses in every subnet for themselves. [CIDR Reference](/tools/cidr-reference/) shows what is left on AWS, Azure and Google Cloud.

## Writing IPv6

One address can be written in many ways, so [RFC 5952](https://www.rfc-editor.org/rfc/rfc5952.html#section-4) picks one: lower case, no leading zeros, and `::` for the longest run of zero groups. If two runs are equally long, the first one is shortened. A single zero group stays.

| Written as                                | Short form          |
| ----------------------------------------- | ------------------- |
| `2001:0db8:0000:0000:0001:0000:0000:0001` | `2001:db8::1:0:0:1` |
| `2001:db8:0:1:0:0:0:1`                    | `2001:db8:0:1::1`   |
| `::ffff:c000:201`                         | `::ffff:192.0.2.1`  |

## An IPv6 address from a MAC

Devices that use EUI-64 build the second half of their address from the MAC: put `ff:fe` in the middle and flip the seventh bit ([RFC 4291](https://www.rfc-editor.org/rfc/rfc4291.html#appendix-A)).

```text
MAC                  00:1a:2b:3c:4d:5e
interface id         021a:2bff:fe3c:4d5e
in 2001:db8:1:2::    2001:db8:1:2:21a:2bff:fe3c:4d5e
solicited node       ff02::1:ff3c:4d5e
Ethernet multicast   33:33:ff:3c:4d:5e
```

It works in reverse too: [IPv6 Tools](/tools/ipv6-tools/) shows the MAC inside such an address. Most phones and laptops now use random addresses instead, and those give nothing away.

## MTU and MSS

A tunnel adds its own headers to every packet, so less fits inside. The TCP maximum segment size (MSS) is what remains after the inner IP and TCP headers: 40 bytes less for IPv4, 60 for IPv6.

| On a 1500 byte link | Added | MTU inside | MSS over IPv4 | MSS over IPv6 |
| ------------------- | ----- | ---------- | ------------- | ------------- |
| Nothing             | 0     | 1500       | 1460          | 1440          |
| PPPoE               | 8     | 1492       | 1452          | 1432          |
| VXLAN over IPv4     | 50    | 1450       | 1410          | 1390          |
| WireGuard over IPv4 | 60    | 1440       | 1400          | 1380          |

IPsec depends on the cipher, because some pad every packet to a full block. [MTU Calculator](/tools/mtu-calculator/) works that out and stacks several tunnels.
