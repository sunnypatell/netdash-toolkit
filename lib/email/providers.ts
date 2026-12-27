export interface MailProvider {
  name: string
  // host name endings its mail servers use
  mx?: string[]
  // what to include in spf so it may send
  spf?: string
}

export const MAIL_PROVIDERS: MailProvider[] = [
  {
    name: "Google Workspace",
    mx: ["l.google.com", "smtp.google.com", "googlemail.com"],
    spf: "_spf.google.com",
  },
  {
    name: "Microsoft 365",
    mx: ["mail.protection.outlook.com", "mx.microsoft"],
    spf: "spf.protection.outlook.com",
  },
  { name: "Amazon SES", mx: ["amazonaws.com", "amazonses.com"], spf: "amazonses.com" },
  { name: "SendGrid", mx: ["sendgrid.net"], spf: "sendgrid.net" },
  { name: "Mailgun", mx: ["mailgun.org"], spf: "mailgun.org" },
  { name: "Mailchimp", spf: "servers.mcsv.net" },
  { name: "Mailchimp Transactional", spf: "spf.mandrillapp.com" },
  { name: "Postmark", mx: ["postmarkapp.com"], spf: "spf.mtasv.net" },
  { name: "Brevo", spf: "spf.brevo.com" },
  { name: "Mailjet", spf: "spf.mailjet.com" },
  { name: "SparkPost", mx: ["sparkpostmail.com"], spf: "sparkpostmail.com" },
  { name: "MailerSend", spf: "_spf.mailersend.net" },
  { name: "Campaign Monitor", spf: "_spf.createsend.com" },
  { name: "Constant Contact", spf: "spf.constantcontact.com" },
  { name: "Salesforce", spf: "_spf.salesforce.com" },
  { name: "Marketo", spf: "mktomail.com" },
  { name: "Zendesk", mx: ["zendesk.com"], spf: "mail.zendesk.com" },
  { name: "Freshdesk", spf: "email.freshdesk.com" },
  { name: "Help Scout", spf: "helpscoutemail.com" },
  { name: "Atlassian", spf: "_spf.atlassian.net" },
  { name: "Proton Mail", mx: ["protonmail.ch"], spf: "_spf.protonmail.ch" },
  { name: "Fastmail", mx: ["messagingengine.com"], spf: "spf.messagingengine.com" },
  {
    name: "Zoho Mail",
    mx: ["zoho.com", "zoho.eu", "zoho.in", "zohomail.com"],
    spf: "zohomail.com",
  },
  { name: "iCloud Mail", mx: ["mail.icloud.com"], spf: "icloud.com" },
  { name: "Cloudflare Email Routing", mx: ["mx.cloudflare.net"], spf: "_spf.mx.cloudflare.net" },
  { name: "Migadu", mx: ["migadu.com"], spf: "spf.migadu.com" },
  { name: "Yandex 360", mx: ["yandex.net", "yandex.ru"], spf: "_spf.yandex.net" },
  { name: "GoDaddy", mx: ["secureserver.net"], spf: "secureserver.net" },
  { name: "Namecheap Private Email", mx: ["privateemail.com"], spf: "spf.privateemail.com" },
  { name: "Hostinger", mx: ["hostinger.com"], spf: "_spf.mail.hostinger.com" },
  { name: "Titan", mx: ["titan.email"], spf: "spf.titan.email" },
  { name: "Rackspace", mx: ["emailsrvr.com"], spf: "emailsrvr.com" },
  { name: "OVHcloud", mx: ["ovh.net"], spf: "mx.ovh.com" },
  { name: "Mimecast", mx: ["mimecast.com", "mimecast.co.za"], spf: "_netblocks.mimecast.com" },
  { name: "Proofpoint", mx: ["pphosted.com", "ppe-hosted.com"] },
  { name: "Barracuda", mx: ["barracudanetworks.com"] },
  { name: "Cisco Secure Email", mx: ["iphmx.com"] },
  { name: "Symantec Email Security", mx: ["messagelabs.com"] },
  { name: "Trend Micro", mx: ["trendmicro.com", "trendmicro.eu"] },
  { name: "Sophos", mx: ["sophos.com"] },
  { name: "Forcepoint", mx: ["mailcontrol.com"] },
  { name: "Trellix", mx: ["fireeyecloud.com"] },
  { name: "Hornetsecurity", mx: ["hornetsecurity.com", "antispameurope.com"] },
  { name: "SpamExperts", mx: ["antispamcloud.com", "spamexperts.com"] },
  { name: "Outlook.com", mx: ["olc.protection.outlook.com"] },
  { name: "Microsoft", mx: ["outlook.com"] },
  { name: "Cloudflare Email Security", mx: ["inbound.cf-emailsecurity.net"] },
  { name: "Namecheap forwarding", mx: ["registrar-servers.com"] },
  { name: "Infomaniak", mx: ["infomaniak.ch"] },
  { name: "Yahoo Mail", mx: ["yahoodns.net"] },
  { name: "Tuta", mx: ["tutanota.de"] },
  { name: "mailbox.org", mx: ["mailbox.org"] },
  { name: "Gandi", mx: ["gandi.net"] },
  { name: "IONOS", mx: ["ionos.com", "ionos.de", "kundenserver.de", "perfora.net"] },
  { name: "DreamHost", mx: ["dreamhost.com"] },
  { name: "SiteGround", mx: ["mailspamprotection.com"] },
  { name: "Mail.ru", mx: ["mail.ru"] },
  { name: "Tencent", mx: ["qq.com"] },
  { name: "Alibaba Mail", mx: ["mxhichina.com", "aliyun.com"] },
  { name: "ImprovMX", mx: ["improvmx.com"] },
  { name: "Forward Email", mx: ["forwardemail.net"] },
]

export const SPF_SERVICES = MAIL_PROVIDERS.filter(
  (provider): provider is MailProvider & { spf: string } => provider.spf !== undefined
)

// longest ending wins, so outlook.com mailboxes are not mistaken for microsoft 365
export function providerOfMx(host: string): MailProvider | null {
  let best: { provider: MailProvider; length: number } | null = null
  for (const provider of MAIL_PROVIDERS) {
    for (const ending of provider.mx ?? []) {
      const matches = host === ending || host.endsWith(`.${ending}`)
      if (matches && ending.length > (best?.length ?? 0)) best = { provider, length: ending.length }
    }
  }
  return best?.provider ?? null
}

// _spf.google.com used to be made of these, and records still name them directly
const GOOGLE_NETBLOCKS = /^_netblocks[23]?\.google\.com$/

export function serviceOfInclude(domain: string): string | null {
  const include = GOOGLE_NETBLOCKS.test(domain) ? "_spf.google.com" : domain
  return SPF_SERVICES.find((provider) => provider.spf === include)?.name ?? null
}
