export interface RegexStep {
  text: string
  says: string
  // how many groups it sits inside
  depth: number
}

export interface RegexExplanation {
  steps: RegexStep[]
  // names of the capture groups, in order; null where a group has none
  groups: Array<string | null>
  // a repeated group that itself repeats without limit, the usual cause of a runaway match
  nested: string | null
  // parts that go and rust engines leave out
  unusual: string[]
}

const ESCAPES: Record<string, string> = {
  d: "a digit",
  D: "anything but a digit",
  w: "a letter, digit or underscore",
  W: "anything but a letter, digit or underscore",
  s: "a space, tab or line break",
  S: "anything but a space, tab or line break",
  b: "the edge of a word",
  B: "not the edge of a word",
  n: "a line break",
  r: "a carriage return",
  t: "a tab",
  f: "a form feed",
  v: "a vertical tab",
  "0": "a null character",
}

const IN_CLASS: Record<string, string> = {
  d: "digits",
  D: "non-digits",
  w: "letters, digits, underscore",
  W: "anything but letters, digits, underscore",
  s: "spaces and line breaks",
  S: "anything but spaces",
  n: "line break",
  r: "carriage return",
  t: "tab",
  b: "backspace",
}

const RANGE_NAMES: Record<string, string> = {
  "a-z": "a to z",
  "A-Z": "A to Z",
  "0-9": "digits",
}

interface Quantifier {
  text: string
  says: string
  endless: boolean
}

function quantifierAt(pattern: string, at: number): Quantifier | null {
  const match = /^(?:[*+?]|\{(\d+)(,?)(\d*)\})(\??)/.exec(pattern.slice(at))
  if (!match) return null
  const [text, least, comma, most, lazy] = match
  const sign = text[0]
  const count =
    sign === "*"
      ? "any number of times"
      : sign === "+"
        ? "one or more times"
        : sign === "?"
          ? "optional"
          : !comma
            ? `${least} times`
            : most
              ? `${least} to ${most} times`
              : `${least} or more times`
  return {
    text,
    says: lazy ? `${count}, as few as possible` : count,
    endless: sign === "*" || sign === "+" || (comma === "," && !most),
  }
}

const quote = (text: string) => (text === " " ? "a space" : `"${text}"`)

/** the end of a class, counting the nested ones the v flag allows */
function classEnd(pattern: string, start: number, sets: boolean): number {
  let depth = 0
  for (let at = start; at < pattern.length; at++) {
    if (pattern[at] === "\\") at++
    else if (pattern[at] === "[" && (sets || depth === 0)) depth++
    else if (pattern[at] === "]" && --depth === 0) return at + 1
  }
  return pattern.length
}

function explainClass(text: string): string {
  const inverted = text[1] === "^"
  const body = text.slice(inverted ? 2 : 1, -1)
  if (/^\[|&&|--/.test(body)) return "one character from this set"
  if (!body) return inverted ? "any character at all" : "nothing, so this never matches"
  const parts: string[] = []
  const singles: string[] = []
  const member = /\\p\{([^}]+)\}|\\u\{[^}]+\}|\\u[\da-f]{4}|\\x[\da-f]{2}|\\(.)|([\s\S])/giu
  const items = [...body.matchAll(member)].map((match) => match[0])
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (items[i + 1] === "-" && items[i + 2] !== undefined) {
      const range = `${item}-${items[i + 2]}`
      parts.push(RANGE_NAMES[range] ?? `${item} to ${items[i + 2]}`)
      i += 2
    } else if (item.startsWith("\\p")) parts.push(`Unicode ${item.slice(3, -1)}`)
    else if (item[0] === "\\" && IN_CLASS[item[1]]) parts.push(IN_CLASS[item[1]])
    else if (item === " ") parts.push("space")
    else singles.push(item[0] === "\\" && item.length === 2 ? item[1] : item)
  }
  // a lone full stop or comma would read as part of the sentence
  const alone = singles.length === 1 && singles[0] !== '"' ? `"${singles[0]}"` : singles.join(" ")
  const all = [...parts, ...(alone ? [alone] : [])].join(", ")
  return inverted ? `any character except ${all}` : `one of ${all}`
}

function explainEscape(
  pattern: string,
  at: number
): { text: string; says: string; literal?: string } {
  const rest = pattern.slice(at)
  const property = /^\\([pP])\{([^}]+)\}/.exec(rest)
  if (property) {
    const not = property[1] === "P" ? "anything but " : ""
    const known: Record<string, string> = {
      L: "a letter",
      N: "a number",
      P: "punctuation",
      Lu: "a capital letter",
    }
    return {
      text: property[0],
      says: `${not}${known[property[2]] ?? `a character with ${property[2]}`}, in any script`,
    }
  }
  const code = /^\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2}))/i.exec(rest)
  if (code) {
    const point = parseInt(code[1] ?? code[2] ?? code[3], 16)
    const name = `U+${point.toString(16).toUpperCase().padStart(4, "0")}`
    return { text: code[0], says: `the character ${name}` }
  }
  const named = /^\\k<([^>]+)>/.exec(rest)
  if (named) return { text: named[0], says: `the same text group ${named[1]} matched` }
  const back = /^\\([1-9]\d*)/.exec(rest)
  if (back) return { text: back[0], says: `the same text group ${back[1]} matched` }
  const char = rest[1] ?? ""
  const says = ESCAPES[char]
  return says
    ? { text: rest.slice(0, 2), says }
    : { text: rest.slice(0, 2), says: quote(char), literal: char }
}

/** a valid pattern in words, one part at a time */
export function explainRegex(pattern: string, flags = ""): RegexExplanation {
  const steps: RegexStep[] = []
  const groups: Array<string | null> = []
  const unusual = new Set<string>()
  let nested: string | null = null
  let at = 0

  // returns whether anything inside repeats without limit
  function sequence(depth: number): boolean {
    let endless = false
    let literal = ""
    let source = ""
    const flush = () => {
      if (source) {
        steps.push({
          text: source,
          says: literal === " " ? "a space" : `the text "${literal}"`,
          depth,
        })
      }
      literal = ""
      source = ""
    }

    while (at < pattern.length && pattern[at] !== ")") {
      const char = pattern[at]
      if (char === "|") {
        flush()
        steps.push({ text: "|", says: "or", depth })
        at++
        continue
      }

      if (char === "(") {
        flush()
        const start = at
        const open = /^\((?:\?(?:<([^=!>][^>]*)>|<=|<!|=|!|[a-z]*(?:-[a-z]+)?:))?/i.exec(
          pattern.slice(at)
        )!
        const text = open[0]
        const step: RegexStep = { text, says: "", depth }
        steps.push(step)
        at += text.length
        let says: string
        if (text === "(?=") says = "only if this comes next"
        else if (text === "(?!") says = "only if this does not come next"
        else if (text === "(?<=") says = "only if this comes just before"
        else if (text === "(?<!") says = "only if this does not come just before"
        else if (text === "(" || open[1]) {
          groups.push(open[1] ?? null)
          says = `group ${groups.length}${open[1] ? `, named ${open[1]}` : ""}, kept as a result`
        } else says = text === "(?:" ? "these together" : "these together, with their own flags"
        if (/^\(\?<?[=!]/.test(text)) unusual.add("lookaround")
        const inside = sequence(depth + 1)
        at++
        const times = quantifierAt(pattern, at)
        if (times) {
          at += times.text.length
          says = `${says}, ${times.says}`
        }
        const whole = pattern.slice(start, at)
        if (times?.endless && inside) nested ??= whole
        endless ||= inside || Boolean(times?.endless)
        step.says = `${says}:`
        step.text = `${text} ... )${times?.text ?? ""}`
        continue
      }

      let text = char
      let says: string
      let plain: string | undefined
      if (char === "[") {
        text = pattern.slice(at, classEnd(pattern, at, flags.includes("v")))
        says = explainClass(text)
      } else if (char === "\\") {
        const escape = explainEscape(pattern, at)
        ;({ text, says } = escape)
        plain = escape.literal
        if (/^\\(?:[1-9]|k<)/.test(text)) unusual.add("backreferences")
      } else if (char === ".") {
        says = flags.includes("s") ? "any character" : "any character except a line break"
      } else if (char === "^") {
        says = flags.includes("m") ? "the start of a line" : "the start of the text"
      } else if (char === "$") {
        says = flags.includes("m") ? "the end of a line" : "the end of the text"
      } else {
        text = String.fromCodePoint(pattern.codePointAt(at)!)
        says = quote(text)
        plain = text
      }
      at += text.length || 1

      const times = quantifierAt(pattern, at)
      if (plain !== undefined && !times) {
        literal += plain
        source += text
        continue
      }
      flush()
      if (times) {
        at += times.text.length
        endless ||= times.endless
      }
      steps.push({
        text: text + (times?.text ?? ""),
        says: times ? `${says}, ${times.says}` : says,
        depth,
      })
    }
    flush()
    return endless
  }

  while (at < pattern.length) {
    sequence(0)
    // only an unbalanced bracket gets here
    at++
  }
  return { steps, groups, nested, unusual: [...unusual] }
}

const POSIX: Record<string, string> = {
  alpha: "a-zA-Z",
  digit: "0-9",
  alnum: "a-zA-Z0-9",
  upper: "A-Z",
  lower: "a-z",
  space: "\\s",
  xdigit: "0-9A-Fa-f",
  punct: "!-\\/:-@\\[-`{-~",
}

/** python, pcre and posix spellings rewritten for javascript, or null when there are none */
export function fromOtherDialect(
  pattern: string,
  flags: string
): { pattern: string; flags: string } | null {
  let extra = ""
  const perLine = flags.includes("m") || /^\(\?[a-z]*m/i.test(pattern)
  const next = pattern
    .replace(/^\(\?([imsu]+)\)/, (_, letters: string) => {
      extra = letters
      return ""
    })
    .replace(/\(\?P</g, "(?<")
    .replace(/\(\?P=(\w+)\)/g, "\\k<$1>")
    .replace(/\[:(\w+):\]/g, (whole, name: string) => POSIX[name] ?? whole)
    .replace(/(\\\\)|\\A/g, (whole, escaped) => escaped ?? (perLine ? "(?<![\\s\\S])" : "^"))
    .replace(/(\\\\)|\\Z/g, (whole, escaped) => escaped ?? "(?=\\n?(?![\\s\\S]))")
    .replace(/(\\\\)|\\z/g, (whole, escaped) => escaped ?? (perLine ? "(?![\\s\\S])" : "$"))
  if (next === pattern) return null
  const merged = [...new Set(flags + extra)].join("")
  return { pattern: next, flags: merged }
}

const ERRORS: Array<[RegExp, string]> = [
  [/unterminated (?:group|parenthetical)|missing \)/i, "a ( has no closing )."],
  [/unterminated character class|missing (?:terminating )?\]/i, "a [ has no closing ]."],
  [/unmatched '?\)|unmatched parenthes/i, "a ) has no opening (. For a plain bracket, write \\)."],
  [
    /nothing to repeat/i,
    "a *, + or ? has nothing before it to repeat. For the character itself, write \\*.",
  ],
  [
    /invalid (?:regexp )?group|unrecognized character after \(\?|invalid property name in/i,
    "a group starts in a way JavaScript does not know. A named one is written (?<name>...).",
  ],
  [/capture group name/i, "a group name is empty, used twice or has a character it cannot have."],
  [/\\ at end/i, "it ends in a lone \\. For the character itself, write \\\\."],
  [/out of order/i, "a range runs backwards. Write the lower end first, such as a-z or {2,5}."],
  [
    /invalid (?:unicode )?escape|identity escape|incomplete quantifier|lone quantifier/i,
    "the u and v flags do not allow a \\ before a plain character, or a lone { or }.",
  ],
  [/invalid named reference/i, "\\k<name> points at a group that does not exist."],
]

/** the engine's complaint in plain words, or its own words when it is a rare one */
export function plainRegexError(message: string, pattern: string): string {
  if (/\(\?>/.test(pattern))
    return "The pattern is not valid: JavaScript has no atomic groups. Write (?:...) in place of (?>...)."
  if (/[^\\][+*?}]\+/.test(pattern) && /nothing to repeat/i.test(message))
    return "The pattern is not valid: JavaScript has no possessive repeats. Write a+ in place of a++."
  const known = ERRORS.find(([test]) => test.test(message))
  return `The pattern is not valid: ${known ? known[1] : `${message.slice(message.lastIndexOf(": ") + 1).trim()}.`}`
}

/** a pasted /pattern/flags literal, or null for anything else */
export function readRegexLiteral(text: string): { pattern: string; flags: string } | null {
  const literal = /^\/((?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+)\/([dgimsuvy]*)[,;]?$/.exec(
    text.trim()
  )
  return literal ? { pattern: literal[1], flags: literal[2] } : null
}
