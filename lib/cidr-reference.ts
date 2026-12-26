import { readMask } from "@/lib/mask-convert"
import { COMMON_SUBNETS } from "@/lib/reference/common-subnets"
import { SUBNET_MASKS } from "@/lib/reference/subnet-masks"

export type Cloud = "aws" | "azure" | "gcp"

interface CloudRule {
  name: string
  // addresses the provider keeps in every subnet
  reserved: number
  largest: number
  smallest: number
  source: string
}

export const CLOUD_RULES: Record<Cloud, CloudRule> = {
  aws: {
    name: "AWS",
    reserved: 5,
    largest: 16,
    smallest: 28,
    source: "https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html",
  },
  azure: {
    name: "Azure",
    reserved: 5,
    largest: 2,
    smallest: 29,
    source: "https://learn.microsoft.com/en-us/azure/virtual-network/virtual-networks-faq",
  },
  gcp: {
    name: "Google Cloud",
    reserved: 4,
    largest: 4,
    smallest: 29,
    source: "https://docs.cloud.google.com/vpc/docs/subnets",
  },
}

export interface CIDREntry {
  prefix: number
  mask: string
  wildcard: string
  totalAddresses: number
  usableHosts: number
  // null when the provider does not accept a subnet of this size
  cloud: Record<Cloud, number | null>
  use: string
}

function cloudUsable(prefix: number, { reserved, largest, smallest }: CloudRule): number | null {
  return prefix < largest || prefix > smallest ? null : 2 ** (32 - prefix) - reserved
}

const USES = new Map([
  [0, "The default route"],
  [4, "All of multicast, 224.0.0.0/4"],
  [8, "The largest private block, 10.0.0.0/8"],
  [10, "Carrier-grade NAT, 100.64.0.0/10"],
  [12, "Private block 172.16.0.0/12"],
  [16, "Private block 192.168.0.0/16, the largest AWS VPC"],
  [20, "Default subnets on AWS and Google Cloud"],
  ...COMMON_SUBNETS.map((entry): [number, string] => [entry.prefix, entry.useCase]),
])

export const CIDR_TABLE: readonly CIDREntry[] = [...SUBNET_MASKS]
  .sort((a, b) => a.prefix - b.prefix)
  .map((entry) => ({
    ...entry,
    totalAddresses: 2 ** (32 - entry.prefix),
    cloud: {
      aws: cloudUsable(entry.prefix, CLOUD_RULES.aws),
      azure: cloudUsable(entry.prefix, CLOUD_RULES.azure),
      gcp: cloudUsable(entry.prefix, CLOUD_RULES.gcp),
    },
    use: USES.get(entry.prefix) ?? "",
  }))

export interface CidrSearch {
  entries: readonly CIDREntry[]
  // set when the search was a host count: the smallest size that holds it
  hosts?: number
}

// a length, any form of a mask, a host count, part of a mask, or a word from the last column
export function searchCidrs(query: string): CidrSearch {
  const text = query.trim().toLowerCase()
  if (!text) return { entries: CIDR_TABLE }
  // "2" is on its way to "24", so short numbers match from the front
  const short = /^\/?(\d{1,2})$/.exec(text)
  if (short && Number(short[1]) <= 32) {
    return { entries: CIDR_TABLE.filter((entry) => String(entry.prefix).startsWith(short[1])) }
  }
  const read = readMask(text)
  if (read?.kind === "mask") {
    return {
      entries: CIDR_TABLE.filter((entry) => entry.prefix === read.prefix),
      ...(read.hosts === undefined ? {} : { hosts: read.hosts }),
    }
  }
  return {
    entries: CIDR_TABLE.filter((entry) =>
      [entry.mask, entry.wildcard, entry.use.toLowerCase()].some((value) => value.includes(text))
    ),
  }
}
