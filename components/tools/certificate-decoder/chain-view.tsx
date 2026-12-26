import { CheckCircle2, CircleHelp, OctagonAlert } from "lucide-react"
import { Section } from "@/components/net/section"
import { CopyButton } from "@/components/ui/copy-button"
import { displayName, isCa, partyName, type Certificate } from "@/lib/x509/certificate"
import type { Chain } from "@/lib/x509/chain"
import { validityText } from "@/lib/x509/dates"
import { certificatePem } from "@/lib/x509/decode"
import type { SignatureVerdict } from "@/lib/x509/verify"

const LINK: Record<SignatureVerdict, { icon: typeof CircleHelp; tone: string; text: string }> = {
  valid: { icon: CheckCircle2, tone: "text-success", text: "Signature verified with the next one" },
  invalid: { icon: OctagonAlert, tone: "text-destructive", text: "Not signed by the next one" },
  unchecked: {
    icon: CircleHelp,
    tone: "text-muted-foreground",
    text: "Names match; this browser cannot check the signature",
  },
}

const role = (certificate: Certificate, index: number) =>
  isCa(certificate)
    ? certificate.selfIssued
      ? "Root"
      : "Intermediate"
    : index === 0
      ? "Server"
      : ""

export function ChainView({
  chain,
  now,
  title = "Chain",
  // who the last issuer is, for a chain a server sent
  missing = "not included",
}: {
  chain: Chain
  now: number
  title?: string
  missing?: string
}) {
  const certificates = chain.links.map(({ certificate }) => certificate)
  const last = certificates[certificates.length - 1]
  return (
    <Section
      title={title}
      aside={
        <span className="flex items-center gap-1">
          Copy in order
          <CopyButton value={certificates.map(certificatePem).join("")} label="chain in order" />
        </span>
      }
    >
      <ol className="space-y-4">
        {chain.links.map(({ certificate, signedByNext }, index) => {
          const link = signedByNext && LINK[signedByNext]
          return (
            <li key={certificate.serial + index} className="flex gap-3 text-sm">
              <span className="text-muted-foreground tabular w-4 shrink-0 font-mono">
                {index + 1}
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium break-words">
                  {displayName(certificate)}{" "}
                  <span className="text-muted-foreground font-normal">
                    {role(certificate, index)}
                  </span>
                </p>
                <p className="text-muted-foreground">
                  {certificate.key.label}. {validityText(certificate, now)}.
                </p>
                {link && (
                  <p className="flex items-center gap-1.5">
                    <link.icon className={`size-4 shrink-0 ${link.tone}`} aria-hidden="true" />
                    {link.text}
                  </p>
                )}
              </div>
            </li>
          )
        })}
        {!chain.complete && (
          <li className="text-muted-foreground flex gap-3 text-sm">
            <span className="tabular w-4 shrink-0 font-mono">{chain.links.length + 1}</span>
            <span>
              {partyName(last.issuer)}, {missing}
            </span>
          </li>
        )}
      </ol>
    </Section>
  )
}
