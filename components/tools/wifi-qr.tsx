"use client"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { parseAsBoolean, parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { toast } from "sonner"
import { Download, Eye, EyeOff, Printer, QrCode } from "lucide-react"
import { Section } from "@/components/net/section"
import { Answer } from "@/components/ui/answer"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/ui/copy-button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { LoadFromProject } from "@/components/ui/load-from-project"
import { SaveToProject } from "@/components/ui/save-to-project"
import { ToolHeader } from "@/components/ui/tool-header"
import { downloadBlob } from "@/lib/download"
import {
  QUIET_ZONE,
  SECURITY_LABELS,
  buildWifiUri,
  isReady,
  qrFileStem,
  qrPath,
  qrSvg,
  utf8Length,
  validateWifiConfig,
  type QrModules,
  type WifiConfig,
} from "@/lib/wifi-qr"
import { Pick, Tick } from "./wireless-tools/pick"

const SECURITY_TYPES = ["wpa2", "wpa3", "open", "wep"] as const

async function toPng(modules: QrModules): Promise<Blob | null> {
  const side = modules.size + QUIET_ZONE * 2
  const scale = Math.ceil(1200 / side)
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = side * scale
  const context = canvas.getContext("2d")
  if (!context) return null
  context.fillStyle = "white"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.scale(scale, scale)
  context.fillStyle = "black"
  context.fill(new Path2D(qrPath(modules)))
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"))
}

export function WifiQRGenerator() {
  const [query, setQuery] = useQueryStates(
    {
      ssid: parseAsString.withDefault(""),
      security: parseAsStringLiteral(SECURITY_TYPES).withDefault("wpa2"),
      hidden: parseAsBoolean.withDefault(false),
    },
    { history: "replace" }
  )
  // memory only: never the address, never a saved project
  const [password, setPassword] = useState("")
  const [shown, setShown] = useState(false)
  const [printsPassword, setPrintsPassword] = useState(true)
  const [code, setCode] = useState<{ text: string; modules: QrModules } | null>(null)

  const { ssid, security, hidden } = query
  const config: WifiConfig = useMemo(
    () => ({ ssid, security, hidden, password }),
    [ssid, security, hidden, password]
  )
  const validation = useMemo(() => validateWifiConfig(config), [config])
  const text = isReady(validation) ? buildWifiUri(config) : ""

  useEffect(() => {
    if (!text) return
    let live = true
    void import("qrcode")
      .then(({ default: QRCode }) => {
        const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" })
        if (live) setCode({ text, modules })
      })
      .catch(() => {
        if (live) toast.error("Could not draw the code", { description: "Reload the page." })
      })
    return () => {
      live = false
    }
  }, [text])

  const modules = code !== null && code.text === text ? code.modules : null
  const ssidBytes = utf8Length(ssid)
  const secured = security !== "open"
  const sentence = `Scan this to join ${ssid}.`

  const download = async (format: "png" | "svg") => {
    if (!modules) return
    const blob =
      format === "svg"
        ? new Blob([qrSvg(modules)], { type: "image/svg+xml" })
        : await toPng(modules)
    if (blob) downloadBlob(blob, `${qrFileStem(ssid)}.${format}`)
    else toast.error("Could not make the PNG", { description: "The SVG download still works." })
  }

  const load = (data: Record<string, unknown>) => {
    void setQuery({
      ssid: typeof data.ssid === "string" ? data.ssid : "",
      security: SECURITY_TYPES.find((type) => type === data.security) ?? "wpa2",
      hidden: data.hidden === true,
    })
    // projects saved before passwords were left out still carry one
    setPassword(typeof data.password === "string" ? data.password : "")
  }

  return (
    <div className="tool-container">
      <ToolHeader
        icon={QrCode}
        title="WiFi QR Generator"
        description="A code guests scan to join your Wi-Fi, to download or print"
        actions={
          <>
            <LoadFromProject itemType="wifi-qr" onLoad={load} size="sm" />
            {ssid && (
              <SaveToProject
                itemType="wifi-qr"
                itemName={ssid}
                itemData={{ ssid, security, hidden }}
                toolSource="WiFi QR Generator"
                size="sm"
              />
            )}
          </>
        }
      />

      <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Field
            label="Network name (SSID)"
            hint={ssidBytes === ssid.length ? undefined : `${ssidBytes} of 32 bytes used`}
            error={ssid ? validation.errors.ssid : null}
          >
            {(control) => (
              <Input
                {...control}
                value={ssid}
                onChange={(event) => void setQuery({ ssid: event.target.value })}
                placeholder="Guest Wi-Fi"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="h-10 md:text-sm"
              />
            )}
          </Field>

          <Pick
            label="Security"
            value={security}
            options={SECURITY_TYPES.map((type) => [type, SECURITY_LABELS[type]] as const)}
            onPick={(next) => void setQuery({ security: next })}
          />

          {secured && (
            <Field
              label="Password"
              hint="Stays on this page. It is not in the link, and projects do not save it."
              error={password ? validation.errors.password : null}
            >
              {(control) => (
                <div className="flex gap-2">
                  <Input
                    {...control}
                    type={shown ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    className="h-10 font-mono md:text-sm"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="size-10 shrink-0"
                    aria-label={shown ? "Hide password" : "Show password"}
                    onClick={() => setShown(!shown)}
                  >
                    {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </Button>
                </div>
              )}
            </Field>
          )}

          <Tick
            checked={hidden}
            onChange={(next) => void setQuery({ hidden: next })}
            label="This network hides its name"
          />

          {validation.warnings.length > 0 && (ssid || password) && (
            <ul className="text-warning space-y-1 text-sm">
              {validation.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="max-w-sm space-y-4">
          {modules ? (
            <>
              <Answer spoken={sentence} className="break-words">
                Scan this to join <strong>{ssid}</strong>.
              </Answer>
              <Code modules={modules} label={`Wi-Fi code for ${ssid}`} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => void download("png")}>
                  <Download aria-hidden="true" />
                  PNG
                </Button>
                <Button type="button" variant="outline" onClick={() => void download("svg")}>
                  <Download aria-hidden="true" />
                  SVG
                </Button>
                <Button type="button" variant="outline" onClick={() => window.print()}>
                  <Printer aria-hidden="true" />
                  Print card
                </Button>
              </div>
              {secured && (
                <Tick
                  checked={printsPassword}
                  onChange={setPrintsPassword}
                  label="Write the password on the card"
                />
              )}
              <p className="text-muted-foreground text-sm text-pretty">
                {secured
                  ? "Anyone who can see this code can read the password from it."
                  : "This network is open, so the code holds only its name."}
              </p>
            </>
          ) : (
            <div className="text-muted-foreground flex aspect-square w-full items-center justify-center rounded-lg border border-dashed p-8 text-center text-sm text-pretty">
              {ssid
                ? "Enter the password and the code appears here."
                : "Enter the network name and password and the code appears here."}
            </div>
          )}
        </div>
      </div>

      {modules && (
        <Section
          title="What the code says"
          aside={<CopyButton value={text} label="code text, password included" />}
        >
          <code className="block font-mono text-sm break-all">
            {shown || !secured ? text : buildWifiUri({ ...config, password: "********" })}
          </code>
        </Section>
      )}

      {modules && (
        <PrintCard
          ssid={ssid}
          password={secured && printsPassword ? password : null}
          modules={modules}
        />
      )}
    </div>
  )
}

// always black on white, whatever the theme: scanners need the contrast
function Code({ modules, label }: { modules: QrModules; label: string }) {
  const side = modules.size + QUIET_ZONE * 2
  return (
    <svg
      viewBox={`0 0 ${side} ${side}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className="w-full rounded-lg border bg-white"
    >
      <path d={qrPath(modules)} fill="black" />
    </svg>
  )
}

// ids, because the site print stylesheet hides everything outside the page body by id
const PRINT_ONLY_CARD = `@media print {
  body:has(#wifi-print-card) > :not(#wifi-print-card) { display: none }
  body:has(#main-content) > #wifi-print-card#wifi-print-card { display: block }
}`

// sits outside the app so that printing can hide everything else on the page
function PrintCard({
  ssid,
  password,
  modules,
}: {
  ssid: string
  password: string | null
  modules: QrModules
}) {
  return createPortal(
    <div id="wifi-print-card" className="hidden text-black print:block">
      <style>{PRINT_ONLY_CARD}</style>
      <div className="mx-auto mt-8 w-80 rounded-xl border-2 border-black p-6 text-center">
        <p className="mb-4 text-xl font-semibold">Scan to join the Wi-Fi</p>
        <Code modules={modules} label={`Wi-Fi code for ${ssid}`} />
        <p className="mt-3 text-sm">Network</p>
        <p className="text-lg font-semibold break-words">{ssid}</p>
        {password !== null && (
          <>
            <p className="mt-2 text-sm">Password</p>
            <p className="font-mono text-lg font-semibold break-all">{password}</p>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}
