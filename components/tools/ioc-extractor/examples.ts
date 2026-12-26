export const EXAMPLES = [
  {
    label: "a threat report",
    text: `The dropper was sent from billing[at]invoice-desk-8841[.]top on 4 March. The attachment
Invoice_8841.docm (SHA-256 5f2b7a0c41d9e36b8c07d1fa92e4603b7d58c1e9f0a4b6235c8d7e9f10a2b3c4) runs PowerShell
(T1059.001) and downloads the second stage from hxxps://cdn.invoice-desk-8841[.]top/a/7/
update-check/stage2.exe?id=8841, which it saves as C:\\Users\\Public\\Libraries\\msupd.exe.

It keeps itself running with HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\msupd (T1547.001)
and reports to 45.155.205[.]233:8443 and 2a0b:f4c2::7 every 60 seconds. On servers it tries
CVE-2024-3400 and CVE-2021-44228 first. The ransom note asks for payment to
bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq.

References: https://attack.mitre.org/techniques/T1059/001/, https://www.cisa.gov/news-events, readme.md`,
  },
  {
    label: "firewall log lines",
    text: `Mar  5 02:15:08 fw01 action=deny src=45.155.205.233:51544 dst=10.20.0.14:22 proto=tcp
Mar  5 02:15:09 fw01 action=deny src=45.155.205.233:51546 dst=10.20.0.14:22 proto=tcp
Mar  5 02:15:11 fw01 action=deny src=185.220.101.7:40112 dst=10.20.0.15:3389 proto=tcp
Mar  5 02:16:40 fw01 action=allow src=10.20.0.77:50312 dst=8.8.8.8:53 proto=udp query=cdn.invoice-desk-8841.top
Mar  5 02:16:41 fw01 action=allow src=10.20.0.77:50313 url="http://cdn.invoice-desk-8841.top/a/7/stage2.exe" ua="Chrome/120.0.0.0" mac=00:1a:2b:3c:4d:5e`,
  },
] as const
