import { probeDkim, type DkimReport } from "./dkim"
import { discoverDmarc, isDmarc, type DmarcReport } from "./dmarc"
import { dohAsk, type Ask } from "./dns"
import { checkMx, type MxReport } from "./mx"
import { correctSpf, evaluateSpf, type SpfFix, type SpfReport } from "./spf"
import {
  checkBimi,
  checkDane,
  checkMtaSts,
  checkTlsReporting,
  fetchPolicy,
  type BimiReport,
  type DaneHost,
  type MtaStsReport,
  type PolicyFetch,
  type TlsReportingReport,
} from "./transport"

export interface ReportConsent {
  // the domain dmarc reports are sent to
  host: string
  // the name that has to agree to receive them
  name: string
  state: "allowed" | "missing" | "failed"
}

export interface EmailReport {
  domain: string
  // the dns failure that kept every record out of reach, such as SERVFAIL
  outage: { status: string; detail?: string } | null
  mx: MxReport
  spf: SpfReport
  // null when a machine finds nothing to correct
  spfFix: SpfFix | null
  dkim: DkimReport
  dmarc: DmarcReport
  consent: ReportConsent[]
  mtaSts: MtaStsReport
  tlsReporting: TlsReportingReport
  dane: DaneHost[]
  bimi: BimiReport
}

const within = (name: string, parent: string) => name === parent || name.endsWith(`.${parent}`)

// rfc 9990 section 4: a mailbox in another organization has to say it wants the reports
async function checkConsent(dmarc: DmarcReport, ask: Ask): Promise<ReportConsent[]> {
  const { record, policyDomain, organizationalDomain } = dmarc
  if (!record || !policyDomain) return []
  const hosts = new Set([...record.rua, ...record.ruf].flatMap((entry) => entry.host ?? []))
  const outside = [...hosts].filter(
    (host) => !within(host, organizationalDomain) && !within(organizationalDomain, host)
  )
  return Promise.all(
    outside.map(async (host): Promise<ReportConsent> => {
      const name = `${policyDomain}._report._dmarc.${host}`
      const answer = await ask(name, "TXT")
      if (!answer.ok) return { host, name, state: "failed" }
      const allowed = answer.values.some((value) => isDmarc(value))
      return { host, name, state: allowed ? "allowed" : "missing" }
    })
  )
}

export interface DiagnoseOptions {
  selectors?: readonly string[]
  signal?: AbortSignal
  ask?: Ask
  readPolicyFile?: (domain: string, signal?: AbortSignal) => Promise<PolicyFetch>
  // the dns part is done; only the policy file is still on its way
  onUpdate?: (report: EmailReport) => void
}

export async function diagnoseEmail(
  domain: string,
  { selectors = [], signal, ask, readPolicyFile = fetchPolicy, onUpdate }: DiagnoseOptions = {}
): Promise<EmailReport> {
  // kept for when nothing answered at all: a dead resolver is ours, a servfail is the domain's
  let firstError: unknown
  let outage: EmailReport["outage"] = null
  const lookup = ask ?? dohAsk(signal)
  const tracked: Ask = async (name, type) => {
    const answer = await lookup(name, type)
    if (!answer.ok && answer.status) outage ??= { status: answer.status, detail: answer.detail }
    else if (!answer.ok) firstError ??= answer.error ?? new Error(answer.reason)
    return answer
  }

  const checkSpf = async () => {
    const spf = await evaluateSpf(domain, tracked)
    return { spf, spfFix: await correctSpf(domain, spf, tracked) }
  }
  const [mx, { spf, spfFix }, dkim, dmarc, mtaSts, tlsReporting] = await Promise.all([
    checkMx(domain, tracked),
    checkSpf(),
    probeDkim(domain, tracked, selectors),
    discoverDmarc(domain, tracked),
    checkMtaSts(domain, tracked),
    checkTlsReporting(domain, tracked),
  ])
  const silent = mx.state === "failed" && spf.state === "failed" && dmarc.failed
  if (silent && !outage) throw firstError
  const [dane, bimi, consent] = await Promise.all([
    checkDane(
      mx.hosts.filter((host) => host.state === "ok").map((host) => host.host),
      tracked
    ),
    checkBimi([domain, dmarc.organizationalDomain], tracked),
    checkConsent(dmarc, tracked),
  ])

  const report: EmailReport = {
    domain,
    outage: silent ? outage : null,
    mx,
    spf,
    spfFix,
    dkim,
    dmarc,
    consent,
    mtaSts,
    tlsReporting,
    dane,
    bimi,
  }
  if (mtaSts.policy?.state !== "pending") return report
  onUpdate?.(report)
  const policy = await readPolicyFile(domain, signal)
  return { ...report, mtaSts: { ...mtaSts, policy } }
}
