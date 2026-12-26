import type { Block } from "@/lib/net/cidr"

export interface VlanSubnet {
  block: Block
  gateway: string
  // false when it is only the first usable address
  stated: boolean
}

export interface Vlan {
  line: number
  id: number
  name: string
  subnets: VlanSubnet[]
}

// a run of ports that share everything but the last number; from is null for a name like "uplink"
export interface PortRun {
  stem: string
  from: number | null
  to: number
}

export interface PortLine {
  line: number
  text: string
  runs: PortRun[]
  mode: "access" | "trunk"
  access: number | null
  voice: number | null
  allowed: number[] | "all"
  native: number | null
  note: string
}

export interface LineProblem {
  line: number
  text: string
  reason: string
}
