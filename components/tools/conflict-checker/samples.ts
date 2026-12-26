// what each example shows, and a table that shows it
export const SAMPLES: Record<string, string> = {
  "two devices on one address": `# core-router
Internet  192.168.1.1     -   5475.d0aa.0001  ARPA   Vlan10
Internet  192.168.1.20    4   3cd9.2b11.2233  ARPA   Vlan10
Internet  192.168.1.50    0   b827.eb1a.2b3c  ARPA   Vlan10

# access-switch
Vlan    Mac Address       Type        Ports
  10    3cd9.2b11.2233    DYNAMIC     Gi1/0/4
  10    b827.eb1a.2b3c    DYNAMIC     Gi1/0/12

# laptop
? (192.168.1.1) at 54:75:d0:aa:0:1 on en0 ifscope [ethernet]
? (192.168.1.50) at 3c:d9:2b:11:22:33 on en0 ifscope [ethernet]`,
  "leases against ARP": `IPAddress,ClientId,HostName,LeaseExpiryTime
10.0.5.21,00-1b-21-3a-4b-5c,finance-pc,2026-12-26 09:00
10.0.5.22,00-1b-21-3a-4b-5d,print-room,2026-12-26 09:00

Interface: 10.0.5.9 --- 0xb
  Internet Address      Physical Address      Type
  10.0.5.21             00-1b-21-3a-4b-5c     dynamic
  10.0.5.22             f0-18-98-44-55-66     dynamic
  10.0.5.255            ff-ff-ff-ff-ff-ff     static`,
}
