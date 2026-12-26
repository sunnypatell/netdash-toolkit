"use client"

import { ChevronDown, MapPin } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PLACES, PRESETS, placeName, type PresetId } from "@/lib/net/globalping/locations"

const CONTINENTS = [
  ["NA", "North America"],
  ["SA", "South America"],
  ["EU", "Europe"],
  ["AS", "Asia"],
  ["OC", "Oceania"],
  ["AF", "Africa"],
] as const

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((code) => b.includes(code))

function summary(codes: readonly string[]): string {
  const preset = Object.values(PRESETS).find((entry) => same(entry.codes, codes))
  if (preset) return `From ${preset.label}`
  return codes.length === 1 ? `From ${placeName(codes[0])}` : `From ${codes.length} countries`
}

// where the probes run. every place costs one of the visitor's hourly tests, so the count is in view
export function PlacePicker({
  codes,
  onChange,
  disabled,
}: {
  codes: readonly string[]
  onChange: (codes: readonly string[]) => void
  disabled?: boolean
}) {
  const toggle = (code: string, on: boolean) => {
    const next = on ? [...codes, code] : codes.filter((entry) => entry !== code)
    // an empty pick would mean "anywhere", which is not what unticking the last box says
    if (next.length > 0) onChange(next)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="h-10" disabled={disabled}>
          <MapPin aria-hidden="true" />
          {summary(codes)}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="scrollbar-slim max-h-96 w-60 overflow-y-auto">
        {(Object.keys(PRESETS) as PresetId[]).map((id) => (
          <DropdownMenuItem key={id} onSelect={() => onChange(PRESETS[id].codes)}>
            {PRESETS[id].label}
          </DropdownMenuItem>
        ))}
        {CONTINENTS.map(([id, name]) => (
          <div key={id} role="group" aria-label={name}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{name}</DropdownMenuLabel>
            {PLACES.filter((place) => place.continent === id).map((place) => (
              <DropdownMenuCheckboxItem
                key={place.code}
                checked={codes.includes(place.code)}
                onCheckedChange={(on) => toggle(place.code, on === true)}
                // the menu stays open, since people pick several
                onSelect={(event) => event.preventDefault()}
              >
                {place.name}
              </DropdownMenuCheckboxItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
