"use client"

import { useEffect } from "react"
import { RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { CertificateDetails } from "@/components/tools/certificate-decoder/details"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { fullCertificate, targetLabel, type TlsTarget } from "@/lib/net/providers/tls"
import type { Certificate } from "@/lib/x509/certificate"
import { certificatePem, decodeText } from "@/lib/x509/decode"
import { fingerprintsOf, type Fingerprints } from "@/lib/x509/verify"

interface Loaded {
  certificate: Certificate
  prints: Fingerprints
}

// probes report the main fields only, so the file comes from a second service, and only on request
export default function FullCertificate({
  target,
  sha256,
  pem,
  at,
}: {
  target: TlsTarget
  sha256: string
  pem?: string
  // when the check above ended, so what is kept here never sits under a newer one
  at: number | null
}) {
  const load = useRun<[], Loaded>(
    async ({ signal }) => {
      const known = pem ? decodeText(pem).find((item) => item.kind === "certificate") : undefined
      const certificate = known ?? (await fullCertificate(target, signal))
      return { certificate, prints: await fingerprintsOf(certificate) }
    },
    {
      name: "ssl-checker/certificate",
      input: [],
      by: () => at && [targetLabel(target), sha256, at],
    }
  )
  const { run, open } = load

  useEffect(() => {
    if (pem) open()
  }, [pem, open])

  const { data } = load
  return (
    <Section
      title="Full certificate"
      aside={
        data && (
          <span className="flex items-center gap-1">
            Copy as PEM
            <CopyButton value={certificatePem(data.certificate)} label="certificate as PEM" />
          </span>
        )
      }
    >
      {!data && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="button" variant="outline" disabled={load.busy} onClick={() => run()}>
            {load.busy ? "Fetching" : "Fetch every field"}
          </Button>
          <p className="text-muted-foreground text-sm">
            Extensions, fingerprints and the PEM file. networkcalc.com connects to the host to get
            it.
          </p>
        </div>
      )}
      {load.error !== null && <RunError error={load.error} onRetry={() => run()} />}
      {data && (
        <div className="space-y-6">
          {data.prints.sha256 !== sha256 && (
            <p className="text-sm">
              This is a different certificate from the one the probe saw: the site sends more than
              one.
            </p>
          )}
          <CertificateDetails certificate={data.certificate} prints={data.prints} />
        </div>
      )}
    </Section>
  )
}
