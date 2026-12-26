"use client"

import { FindingList } from "@/components/net/findings"
import { RawOutput } from "@/components/net/raw-output"
import { LoadingRows, RunError } from "@/components/net/run-status"
import { Section } from "@/components/net/section"
import { useRun } from "@/components/net/use-run"
import { Button } from "@/components/ui/button"
import type { Finding } from "@/lib/findings"
import { STUN_HOST, currentAddresses, judgeWebRtc } from "@/lib/net/providers/connection"

const GATHER_MS = 5000

// the browser lists every address it would offer a caller; no call is made and no media is asked for
async function gatherCandidates(signal: AbortSignal): Promise<string[] | null> {
  if (typeof RTCPeerConnection === "undefined") return null
  const peer = new RTCPeerConnection({ iceServers: [{ urls: `stun:${STUN_HOST}:3478` }] })
  const lines: string[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, GATHER_MS)
      const stop = () => {
        clearTimeout(timer)
        reject(signal.reason)
      }
      signal.addEventListener("abort", stop, { once: true })
      peer.onicecandidate = ({ candidate }) => {
        if (candidate?.candidate) lines.push(candidate.candidate)
        else if (!candidate) {
          clearTimeout(timer)
          resolve()
        }
      }
      peer.createDataChannel("")
      peer
        .createOffer()
        .then((offer) => peer.setLocalDescription(offer))
        .catch(reject)
    })
  } finally {
    peer.close()
  }
  return lines
}

export function WebRtcTest() {
  const test = useRun<[], { lines: string[] | null; findings: Finding[] }>(async ({ signal }) => {
    const [lines, web] = await Promise.all([gatherCandidates(signal), currentAddresses(signal)])
    return { lines, findings: judgeWebRtc(lines, web) }
  })

  return (
    <Section
      title="WebRTC leak test"
      description={`Video calls in the browser use WebRTC, and any page can ask it for your addresses, past some VPNs. The test asks ${STUN_HOST} for your address and compares it with the one websites see.`}
    >
      <Button
        type="button"
        variant="outline"
        className="h-10"
        onClick={test.run}
        disabled={test.busy}
      >
        {test.busy ? "Testing" : test.data ? "Test again" : "Test for leaks"}
      </Button>
      <div aria-live="polite" aria-busy={test.busy} className="space-y-3">
        {test.busy && <LoadingRows rows={2} label="Asking WebRTC for addresses" />}
        {test.error !== null && <RunError error={test.error} />}
        {test.data && (
          <>
            <FindingList findings={test.data.findings} />
            <RawOutput
              text={(test.data.lines ?? []).join("\n")}
              label="Candidates the browser offered"
            />
          </>
        )}
      </div>
    </Section>
  )
}
