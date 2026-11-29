"use client"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { CheckCircle2, Key, Shield, ShieldAlert, ShieldCheck, ShieldX, XCircle } from "lucide-react"
import type { EmailDiagnosticResult } from "@/lib/email-auth"

export interface ScoreCardProps {
  result: EmailDiagnosticResult
}

const scoreColor = (score: number): string => {
  if (score >= 60) return "text-success"
  if (score >= 20) return "text-warning"
  return "text-destructive"
}

const scoreLabel = (score: number): string => {
  if (score >= 80) return "Excellent"
  if (score >= 60) return "Good"
  if (score >= 40) return "Fair"
  if (score >= 20) return "Poor"
  return "Critical"
}

export function ScoreCard({ result }: ScoreCardProps) {
  const enforcedDkim = result.dkim.some((d) => d.valid && !d.testing)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span>Email Security Score</span>
          <div className="text-right">
            <span className={`stat text-4xl ${scoreColor(result.overallScore)}`}>
              {result.overallScore}
            </span>
            <span className="text-muted-foreground text-2xl">/100</span>
          </div>
        </CardTitle>
        <CardDescription>
          <Badge
            variant={
              result.overallScore >= 60
                ? "success"
                : result.overallScore >= 40
                  ? "secondary"
                  : "destructive"
            }
          >
            {scoreLabel(result.overallScore)}
          </Badge>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="space-y-1 text-center">
            <div className="flex items-center justify-center">
              {result.mx.records.length > 0 ? (
                <CheckCircle2 className="text-success h-6 w-6" aria-hidden="true" />
              ) : (
                <XCircle className="text-destructive h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <p className="text-sm font-medium">MX</p>
            <p className="text-muted-foreground text-xs">
              {result.mx.nullMx
                ? "Null MX"
                : result.mx.records.length > 0
                  ? `${result.mx.records.length} records`
                  : "Missing"}
            </p>
          </div>
          <div className="space-y-1 text-center">
            <div className="flex items-center justify-center">
              {result.spf.found ? (
                result.spf.valid ? (
                  <ShieldCheck className="text-success h-6 w-6" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="text-warning h-6 w-6" aria-hidden="true" />
                )
              ) : (
                <ShieldX className="text-destructive h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <p className="text-sm font-medium">SPF</p>
            <p className="text-muted-foreground text-xs">
              {result.spf.found ? (result.spf.valid ? "Valid" : "Issues") : "Missing"}
            </p>
          </div>
          <div className="space-y-1 text-center">
            <div className="flex items-center justify-center">
              <Key
                className={`h-6 w-6 ${
                  enforcedDkim
                    ? "text-success"
                    : result.dkim.length > 0
                      ? "text-warning"
                      : "text-destructive"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="text-sm font-medium">DKIM</p>
            <p className="text-muted-foreground text-xs">
              {result.dkim.length > 0 ? `${result.dkim.length} found` : "Not found"}
            </p>
          </div>
          <div className="space-y-1 text-center">
            <div className="flex items-center justify-center">
              <Shield
                className={`h-6 w-6 ${
                  result.dmarc.found
                    ? result.dmarc.valid
                      ? "text-success"
                      : "text-warning"
                    : "text-destructive"
                }`}
                aria-hidden="true"
              />
            </div>
            <p className="text-sm font-medium">DMARC</p>
            <p className="text-muted-foreground text-xs">
              {result.dmarc.found
                ? result.dmarc.policy
                  ? `p=${result.dmarc.policy}`
                  : "Invalid"
                : "Missing"}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
