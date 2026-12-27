import {
  readAddress,
  readAddressList,
  readAsn,
  readConfigLine,
  readMac,
  readRange,
  unfinishedAddress,
  whyNotAddress,
} from "@/lib/quick-answer/address"
import { readCommand, withCommand } from "@/lib/quick-answer/command"
import { DOCUMENTS, dnsRecord } from "@/lib/quick-answer/document"
import { readHost, unfinishedHost, whyNotHost } from "@/lib/quick-answer/host"
import {
  readColor,
  readCron,
  readCve,
  readDate,
  readHash,
  readNumber,
  readNumberList,
  whyNotVlan,
} from "@/lib/quick-answer/number"
import { peel, type QuickAnswer, type Recogniser } from "@/lib/quick-answer/shared"
import { readSoftware } from "@/lib/quick-answer/software"

export type {
  QuickAction,
  QuickAnswer,
  QuickAnswerKind,
  QuickFact,
} from "@/lib/quick-answer/shared"

// nothing here may touch the network: the home page promises it

const SHORT: readonly Recogniser[] = [
  // the addresses and names in a record are not what it is about
  dnsRecord,
  readAddress,
  readAsn,
  readRange,
  readMac,
  readNumber,
  readNumberList,
  readDate,
  readCve,
  readHash,
  readColor,
  readCron,
  readHost,
]

// nothing short is longer than this, bar a link
const SHORT_MAX = 2048

// "10.0.0.0/8, !10.1.0.0/16" as one network would hide what it leaves out
const LEAVES_OUT = /[\d\])][\s,]+!\s*\[?[\d:$]/

function fromCommand(text: string): QuickAnswer | null {
  const command = readCommand(text)
  if (!command) return null
  const { subject, action } = command
  const answer = readAddress(subject) ?? readAsn(subject) ?? readHost(subject)
  return answer && action ? withCommand(answer, action) : answer
}

function first(recognisers: readonly Recogniser[], text: string): QuickAnswer | null {
  for (const recognise of recognisers) {
    try {
      const answer = recognise(text)
      if (answer) return answer
    } catch {
      // a recogniser that throws on odd input must never break the search box
    }
  }
  return null
}

export function quickAnswer(raw: string): QuickAnswer | null {
  const text = raw.trim()
  if (!text) return null
  if (text.length > SHORT_MAX || /[\r\n]/.test(text)) return first(DOCUMENTS, text)
  const bare = peel(text)
  return (
    // to the others a list is its first prefix or its only network
    first([readAddressList, ...SHORT], text) ??
    (bare && bare !== text ? first(SHORT, bare) : null) ??
    first(LEAVES_OUT.test(text) ? [] : [fromCommand, readConfigLine], text) ??
    first([...DOCUMENTS, readSoftware], text)
  )
}

// why something that reads as an address, a port or a vlan cannot be one
export function whyNot(raw: string): string | null {
  const text = raw.trim()
  return whyNotAddress(text) ?? whyNotVlan(text) ?? whyNotHost(text)
}

// what is still missing. only a guess, so it is for text that nothing else matched
export function unfinished(raw: string): string | null {
  const text = raw.trim()
  return unfinishedAddress(text) ?? unfinishedHost(text)
}
