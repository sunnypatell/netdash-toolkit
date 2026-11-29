"use client"

import { useState, useEffect, useId } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { isValidIPv4, isValidIPv6, isValidCIDR, parsePrefixText } from "@/lib/network-utils"
import { cn } from "@/lib/utils"

interface IPInputProps {
  label?: string
  placeholder?: string
  value: string
  onChange: (value: string) => void
  allowCIDR?: boolean
  ipVersion?: "ipv4" | "ipv6" | "both"
  className?: string
  id?: string
  // a caller validating further up renders its own message and names its id here, so the field points at both
  describedBy?: string
  invalid?: boolean
}

const VERSION_LABEL: Record<string, string> = {
  ipv4: "IPv4",
  ipv6: "IPv6",
  both: "IP address",
}

const VERSION_EXAMPLE: Record<string, string> = {
  ipv4: "four octets, for example 192.168.1.1",
  ipv6: "a full or compressed form such as 2001:db8::1",
  both: "192.168.1.1 or 2001:db8::1",
}

export function IPInput({
  label,
  placeholder,
  value,
  onChange,
  allowCIDR = false,
  ipVersion = "both",
  className,
  id,
  describedBy,
  invalid = false,
}: IPInputProps) {
  const [isValid, setIsValid] = useState(true)
  const [addressType, setAddressType] = useState<string>("")
  const generatedId = useId()
  const inputId = id || generatedId
  const errorId = `${inputId}-error`
  const showsOwnError = !isValid && !!value
  // both messages can be on screen at once, so both ids go on the field
  const description = [showsOwnError ? errorId : null, describedBy].filter(Boolean).join(" ")

  const isPrefixInput = label?.toLowerCase().includes("prefix")

  useEffect(() => {
    if (!value) {
      setIsValid(true)
      setAddressType("")
      return
    }

    let valid = false
    let type = ""

    if (isPrefixInput) {
      // strict, not parseInt: "24abc" read as 24 and "2e1" as 2 and both showed as valid
      const prefix = parsePrefixText(value, ipVersion === "ipv4" ? 32 : 128)
      if (prefix !== null) {
        if (ipVersion === "ipv4" && prefix >= 0 && prefix <= 32) {
          valid = true
          type = "IPv4 Prefix"
        } else if (ipVersion === "ipv6" && prefix >= 0 && prefix <= 128) {
          valid = true
          type = "IPv6 Prefix"
        } else if (ipVersion === "both" && prefix >= 0 && prefix <= 128) {
          valid = true
          type = prefix <= 32 ? "IPv4/IPv6 Prefix" : "IPv6 Prefix"
        }
      }
    } else {
      if (allowCIDR && value.includes("/")) {
        valid = isValidCIDR(value)
        if (valid) {
          const [ip] = value.split("/")
          if (isValidIPv4(ip)) {
            type = "IPv4 CIDR"
          } else if (isValidIPv6(ip)) {
            type = "IPv6 CIDR"
          }
        }
      } else {
        if ((ipVersion === "ipv4" || ipVersion === "both") && isValidIPv4(value)) {
          valid = true
          type = "IPv4"
        } else if ((ipVersion === "ipv6" || ipVersion === "both") && isValidIPv6(value)) {
          valid = true
          type = "IPv6"
        }
      }
    }

    setIsValid(valid)
    setAddressType(type)
  }, [value, allowCIDR, ipVersion, isPrefixInput])

  return (
    <div className={cn("space-y-2", className)}>
      {label && <Label htmlFor={inputId}>{label}</Label>}
      <div className="relative">
        <Input
          id={inputId}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            "font-mono",
            (showsOwnError || invalid) && "border-destructive focus-visible:ring-destructive"
          )}
          type={isPrefixInput ? "number" : "text"}
          min={isPrefixInput ? "0" : undefined}
          max={isPrefixInput ? (ipVersion === "ipv6" ? "128" : "32") : undefined}
          aria-invalid={showsOwnError || invalid}
          aria-describedby={description || undefined}
        />
        {addressType && (
          <Badge
            variant={isValid ? "secondary" : "destructive"}
            className="absolute top-1/2 right-2 -translate-y-1/2 transform text-xs"
          >
            {/* aria prohibits aria-label on a roleless span, so sr-only text carries the label instead */}
            <span className="sr-only">Address type: </span>
            {addressType}
          </Badge>
        )}
      </div>
      {/* status, not alert: this validates on every keystroke, so assertive would interrupt mid-address */}
      {!isValid && value && (
        <p id={errorId} className="text-destructive text-sm" role="status">
          {isPrefixInput
            ? `Invalid prefix length (must be 0-${ipVersion === "ipv6" ? "128" : ipVersion === "ipv4" ? "32" : "128"})`
            : // toUpperCase rendered "IPV4". 3.3.3 also wants a way out, not just a verdict
              `Invalid ${VERSION_LABEL[ipVersion]} format${allowCIDR ? " or CIDR notation" : ""}. Expected ${VERSION_EXAMPLE[ipVersion]}${allowCIDR ? ", optionally with /prefix" : ""}`}
        </p>
      )}
    </div>
  )
}
