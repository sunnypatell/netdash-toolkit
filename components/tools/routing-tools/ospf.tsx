"use client"

import { useMemo } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertTriangle, Download, Info, Router, Trash2 } from "lucide-react"
import { CopyButton } from "@/components/ui/copy-button"
import { ResultCard } from "@/components/ui/result-card"
import { toast } from "sonner"
import { dateStamp, downloadTextFile } from "@/lib/download"
import {
  buildOspfConfig,
  evaluateNetworkStatement,
  evaluateOspfArea,
  isInterfaceName,
  splitInterfaceList,
  validateAreaId,
  validateOspfProcessId,
  validateRouterId,
  type OSPFArea,
  type OSPFConfig,
} from "@/lib/routing"

interface OspfPanelProps {
  config: OSPFConfig
  onConfigChange: (next: OSPFConfig) => void
}

const AREA_TYPES: Array<{ value: OSPFArea["type"]; label: string }> = [
  { value: "standard", label: "Standard" },
  { value: "stub", label: "Stub" },
  { value: "totally-stub", label: "Totally stubby (stub no-summary)" },
  { value: "nssa", label: "NSSA" },
]

type AuthChoice = "none" | "simple" | "message-digest"

const authChoiceOf = (area: OSPFArea): AuthChoice =>
  area.authentication ? (area.authMode ?? "simple") : "none"

export function OspfPanel({ config, onConfigChange }: OspfPanelProps) {
  const evaluations = useMemo(
    () =>
      config.networks.map((network) =>
        evaluateNetworkStatement(network.address, network.wildcardMask)
      ),
    [config.networks]
  )

  const configText = useMemo(() => buildOspfConfig(config, evaluations), [config, evaluations])

  const processIdError = validateOspfProcessId(config.processId)
  const routerIdError = validateRouterId(config.routerId)
  const areaChecks = config.areas.map(evaluateOspfArea)
  const passiveNames = config.passiveInterfaces.flatMap(splitInterfaceList)
  const badPassive = passiveNames.filter(
    (name) => name.toLowerCase() !== "default" && !isInterfaceName(name)
  )

  const issues = useMemo(() => {
    const errors: string[] = []
    const warnings: string[] = []
    evaluations.forEach((evaluation, index) => {
      const network = config.networks[index]
      const label = network?.address || `Entry ${index + 1}`
      if (evaluation.error) {
        errors.push(`${label}: ${evaluation.error}`)
        return
      }
      const areaError = network?.address ? validateAreaId(network.area || "0") : null
      if (areaError) {
        errors.push(`${label}: ${areaError}`)
      } else if (evaluation.isValid) {
        evaluation.warnings.forEach((warning) => warnings.push(`${label}: ${warning}`))
      }
    })
    return { errors, warnings }
  }, [config.networks, evaluations])

  const validNetworks = evaluations.filter((evaluation) => evaluation.isValid).length

  const patchNetwork = (index: number, field: "address" | "wildcardMask" | "area", value: string) =>
    onConfigChange({
      ...config,
      networks: config.networks.map((network, i) =>
        i === index ? { ...network, [field]: value } : network
      ),
    })

  const patchArea = (index: number, patch: Partial<OSPFArea>) =>
    onConfigChange({
      ...config,
      areas: config.areas.map((area, i) => (i === index ? { ...area, ...patch } : area)),
    })

  const addArea = () => {
    const used = config.areas.map((area) => Number(area.id)).filter(Number.isInteger)
    const next = String(used.length ? Math.max(...used) + 1 : 0)
    onConfigChange({
      ...config,
      areas: [
        ...config.areas,
        { id: next, type: "standard", authentication: false, authMode: "simple", authKeyId: "1" },
      ],
    })
  }

  const describe = (...ids: Array<string | false | null>) =>
    ids.filter(Boolean).join(" ") || undefined

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Router className="h-5 w-5" aria-hidden="true" />
              OSPF Configuration
            </CardTitle>
            <CardDescription>Generate comprehensive OSPF router configuration</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="ospf-process-id">Process ID</Label>
                <Input
                  id="ospf-process-id"
                  placeholder="1"
                  inputMode="numeric"
                  value={config.processId}
                  onChange={(e) => onConfigChange({ ...config, processId: e.target.value })}
                  aria-invalid={processIdError !== null}
                  aria-describedby={processIdError ? "ospf-process-id-error" : undefined}
                />
                {processIdError && (
                  <p id="ospf-process-id-error" className="text-destructive mt-1 text-sm">
                    {processIdError}
                  </p>
                )}
              </div>
              <div>
                <Label htmlFor="ospf-router-id">Router ID</Label>
                <Input
                  id="ospf-router-id"
                  placeholder="192.0.2.1"
                  value={config.routerId}
                  onChange={(e) => onConfigChange({ ...config, routerId: e.target.value })}
                  aria-invalid={routerIdError !== null}
                  aria-describedby={routerIdError ? "ospf-router-id-error" : undefined}
                />
                {routerIdError && (
                  <p id="ospf-router-id-error" className="text-destructive mt-1 text-sm">
                    {routerIdError}
                  </p>
                )}
              </div>
            </div>

            <div role="group" aria-labelledby="ospf-networks-label">
              <div className="mb-2 flex items-center justify-between">
                <Label id="ospf-networks-label">Network Statements</Label>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onConfigChange({
                      ...config,
                      networks: [...config.networks, { address: "", wildcardMask: "", area: "0" }],
                    })
                  }
                >
                  Add Network
                </Button>
              </div>
              {config.networks.map((network, index) => (
                <div key={index} className="mb-2 grid grid-cols-3 gap-2">
                  <Input
                    aria-label={`Network ${index + 1} address`}
                    placeholder="192.0.2.0"
                    value={network.address}
                    onChange={(e) => patchNetwork(index, "address", e.target.value)}
                  />
                  <Input
                    aria-label={`Network ${index + 1} wildcard mask`}
                    placeholder="0.0.0.255"
                    value={network.wildcardMask}
                    onChange={(e) => patchNetwork(index, "wildcardMask", e.target.value)}
                  />
                  <Input
                    aria-label={`Network ${index + 1} area`}
                    placeholder="0"
                    value={network.area}
                    onChange={(e) => patchNetwork(index, "area", e.target.value)}
                  />
                </div>
              ))}
            </div>

            <div role="group" aria-labelledby="ospf-areas-label" className="space-y-2">
              <div className="flex items-center justify-between">
                <Label id="ospf-areas-label">Areas</Label>
                <Button size="sm" variant="outline" onClick={addArea}>
                  Add Area
                </Button>
              </div>
              {config.areas.map((area, index) => {
                const check = areaChecks[index]
                const auth = authChoiceOf(area)
                const n = index + 1
                return (
                  <div
                    key={index}
                    role="group"
                    aria-label={`Area ${n}`}
                    className="space-y-2 rounded-md border p-3"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.4fr_1.4fr_auto] sm:items-end">
                      <div>
                        <Label htmlFor={`ospf-area-${index}-id`} className="text-xs">
                          Area ID
                        </Label>
                        <Input
                          id={`ospf-area-${index}-id`}
                          placeholder="0"
                          value={area.id}
                          onChange={(e) => patchArea(index, { id: e.target.value })}
                          aria-invalid={check.idError !== null}
                          aria-describedby={
                            check.idError ? `ospf-area-${index}-id-error` : undefined
                          }
                        />
                      </div>
                      <div>
                        <Label htmlFor={`ospf-area-${index}-type`} className="text-xs">
                          Area type
                        </Label>
                        <Select
                          value={area.type}
                          onValueChange={(value) =>
                            patchArea(index, { type: value as OSPFArea["type"] })
                          }
                        >
                          <SelectTrigger
                            id={`ospf-area-${index}-type`}
                            aria-describedby={
                              check.typeError ? `ospf-area-${index}-type-note` : undefined
                            }
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {AREA_TYPES.map((type) => (
                              <SelectItem key={type.value} value={type.value}>
                                {type.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor={`ospf-area-${index}-auth`} className="text-xs">
                          Authentication
                        </Label>
                        <Select
                          value={auth}
                          onValueChange={(value) =>
                            patchArea(
                              index,
                              value === "none"
                                ? { authentication: false }
                                : {
                                    authentication: true,
                                    authMode: value as "simple" | "message-digest",
                                  }
                            )
                          }
                        >
                          <SelectTrigger id={`ospf-area-${index}-auth`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">None</SelectItem>
                            <SelectItem value="simple">Simple password (type 1)</SelectItem>
                            <SelectItem value="message-digest">MD5 (message-digest)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() =>
                          onConfigChange({
                            ...config,
                            areas: config.areas.filter((_, i) => i !== index),
                          })
                        }
                        aria-label={`Remove area ${n}`}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>

                    {check.idError && (
                      <p id={`ospf-area-${index}-id-error`} className="text-destructive text-sm">
                        {check.idError}
                      </p>
                    )}
                    {check.typeError && (
                      <p id={`ospf-area-${index}-type-note`} className="text-warning text-sm">
                        Not applied: {check.typeError}.
                      </p>
                    )}

                    {auth !== "none" && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <div className={auth === "simple" ? "sm:col-span-2" : undefined}>
                          <Label htmlFor={`ospf-area-${index}-key`} className="text-xs">
                            {auth === "simple" ? "Password (up to 8)" : "MD5 key (up to 16)"}
                          </Label>
                          <Input
                            id={`ospf-area-${index}-key`}
                            className="font-mono"
                            autoComplete="off"
                            spellCheck={false}
                            value={area.authKey ?? ""}
                            onChange={(e) => patchArea(index, { authKey: e.target.value })}
                            aria-invalid={check.keyError !== null}
                            aria-describedby={describe(
                              check.keyError && `ospf-area-${index}-key-error`,
                              check.keyWarning && `ospf-area-${index}-key-note`
                            )}
                          />
                        </div>
                        {auth === "message-digest" && (
                          <div>
                            <Label htmlFor={`ospf-area-${index}-key-id`} className="text-xs">
                              Key ID (1-255)
                            </Label>
                            <Input
                              id={`ospf-area-${index}-key-id`}
                              inputMode="numeric"
                              value={area.authKeyId ?? ""}
                              placeholder="1"
                              onChange={(e) => patchArea(index, { authKeyId: e.target.value })}
                              aria-invalid={check.keyIdError !== null}
                              aria-describedby={
                                check.keyIdError ? `ospf-area-${index}-key-id-error` : undefined
                              }
                            />
                          </div>
                        )}
                        <div className="sm:col-span-3">
                          <Label htmlFor={`ospf-area-${index}-interfaces`} className="text-xs">
                            Interfaces in this area to key
                          </Label>
                          <Input
                            id={`ospf-area-${index}-interfaces`}
                            className="font-mono"
                            placeholder="GigabitEthernet0/0, GigabitEthernet0/1"
                            value={area.authInterfaces ?? ""}
                            onChange={(e) => patchArea(index, { authInterfaces: e.target.value })}
                            aria-invalid={check.invalidInterfaces.length > 0}
                            aria-describedby={
                              check.invalidInterfaces.length > 0
                                ? `ospf-area-${index}-interfaces-error`
                                : undefined
                            }
                          />
                        </div>
                      </div>
                    )}
                    {check.keyError && (
                      <p id={`ospf-area-${index}-key-error`} className="text-destructive text-sm">
                        Key not written: {check.keyError}.
                      </p>
                    )}
                    {check.keyIdError && (
                      <p
                        id={`ospf-area-${index}-key-id-error`}
                        className="text-destructive text-sm"
                      >
                        Key not written: {check.keyIdError}.
                      </p>
                    )}
                    {check.keyWarning && (
                      <p id={`ospf-area-${index}-key-note`} className="text-warning text-sm">
                        No key yet: the area command is written, but interfaces need the key too.
                      </p>
                    )}
                    {check.invalidInterfaces.length > 0 && (
                      <p
                        id={`ospf-area-${index}-interfaces-error`}
                        className="text-destructive text-sm"
                      >
                        Not interface names, skipped: {check.invalidInterfaces.join(", ")}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="space-y-1">
              <Label htmlFor="ospf-passive-interfaces">Passive interfaces</Label>
              <Textarea
                id="ospf-passive-interfaces"
                className="min-h-16 font-mono text-sm"
                placeholder={"Loopback0\nGigabitEthernet0/2"}
                // one entry per line round-trips exactly; commas inside a line are split when written
                value={config.passiveInterfaces.join("\n")}
                onChange={(e) =>
                  onConfigChange({ ...config, passiveInterfaces: e.target.value.split("\n") })
                }
                aria-invalid={badPassive.length > 0}
                aria-describedby={
                  badPassive.length > 0
                    ? "ospf-passive-error ospf-passive-hint"
                    : "ospf-passive-hint"
                }
              />
              <p id="ospf-passive-hint" className="text-muted-foreground text-xs">
                One per line or comma separated. Hellos stop on these, and their subnets are still
                advertised. &quot;default&quot; makes every interface passive.
              </p>
              {badPassive.length > 0 && (
                <p id="ospf-passive-error" className="text-destructive text-sm">
                  Not interface names, skipped: {badPassive.join(", ")}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="ospf-redistribute-static"
                  checked={config.redistributeStatic}
                  onCheckedChange={(checked) =>
                    onConfigChange({ ...config, redistributeStatic: !!checked })
                  }
                />
                <Label htmlFor="ospf-redistribute-static">Redistribute Static Routes</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="ospf-redistribute-connected"
                  checked={config.redistributeConnected}
                  onCheckedChange={(checked) =>
                    onConfigChange({ ...config, redistributeConnected: !!checked })
                  }
                />
                <Label htmlFor="ospf-redistribute-connected">Redistribute Connected Routes</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="ospf-default-originate"
                  checked={config.defaultOriginate}
                  onCheckedChange={(checked) =>
                    onConfigChange({ ...config, defaultOriginate: !!checked })
                  }
                />
                <Label htmlFor="ospf-default-originate">Default Information Originate</Label>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ResultCard owns the announcement; a wrapper here nests one live region in another */}
        <div className="space-y-4">
          {(issues.errors.length > 0 || issues.warnings.length > 0) && (
            <Alert variant={issues.errors.length ? "destructive" : "default"}>
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription className="space-y-1 text-sm">
                <strong>
                  {issues.errors.length > 0
                    ? "Resolve the following OSPF validation issues:"
                    : "Review OSPF network warnings:"}
                </strong>
                <ul className="list-inside list-disc space-y-1">
                  {(issues.errors.length > 0 ? issues.errors : issues.warnings).map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <ResultCard
            title="Generated OSPF Configuration"
            data={[
              { label: "Process ID", value: processIdError ? "Invalid" : config.processId.trim() },
              {
                label: "Router ID",
                value: routerIdError ? "Invalid" : config.routerId.trim() || "Auto-selected",
              },
              { label: "Valid Networks", value: `${validNetworks}/${config.networks.length}` },
              {
                label: "Areas",
                value: config.areas
                  .map((area) =>
                    [area.id.trim() || "?", area.type !== "standard" && area.type]
                      .filter(Boolean)
                      .join(" ")
                  )
                  .join(", "),
              },
              {
                label: "Passive Interfaces",
                value: String(passiveNames.length - badPassive.length),
              },
            ]}
          />

          <Card>
            <CardHeader>
              <CardTitle>Configuration Output</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="relative">
                <Textarea
                  aria-label="Generated OSPF configuration"
                  value={configText}
                  readOnly
                  className="min-h-[300px] font-mono text-sm"
                />
                <CopyButton
                  value={configText}
                  label="ospf configuration"
                  variant="outline"
                  className="absolute top-2 right-2"
                />
              </div>
              <div className="mt-4 flex space-x-2">
                <Button
                  onClick={() => {
                    downloadTextFile(configText, `ospf-config-${dateStamp()}.txt`)
                    toast.success("Configuration exported")
                  }}
                  variant="outline"
                  className="flex-1"
                >
                  <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                  Export
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Alert>
        <Info className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          <strong>OSPF Best Practices:</strong> Use area 0 as backbone, configure router-id
          manually, and use passive-interface for networks that don&apos;t need OSPF neighbors.
        </AlertDescription>
      </Alert>
    </div>
  )
}

export default OspfPanel
