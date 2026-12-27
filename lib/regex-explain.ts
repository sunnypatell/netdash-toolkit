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
  // what the pattern would mean with the u flag that it lacks
  needsUnicode: string | null
}

const ESCAPES: Record<string, string> = {
  d: "a digit",
  D: "anything but a digit",
  // javascript leaves out é and every other script here, with the u flag too
  w: "a letter from a to z or A to Z, a digit or an underscore",
  W: "anything but a letter from a to z or A to Z, a digit or an underscore",
  s: "a space, tab or line break",
  S: "anything but a space, tab or line break",
  b: "the edge of a word (only a to z, A to Z, 0 to 9 and _ count)",
  B: "not the edge of a word (only a to z, A to Z, 0 to 9 and _ count)",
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
  w: "a to z, A to Z, digits, underscore",
  W: "anything but a to z, A to Z, digits, underscore",
  s: "spaces and line breaks",
  S: "anything but spaces",
  n: "line break",
  r: "carriage return",
  t: "tab",
  b: "backspace",
  f: "form feed",
  v: "vertical tab",
  "0": "null character",
}

// what ecma-262 annex b makes of an escape depends on the flags and on the groups around it
interface Context {
  unicode: boolean
  groups: number
  named: boolean
}

const codeName = (point: number) => `U+${point.toString(16).toUpperCase().padStart(4, "0")}`

// \x41, \u0041, \cJ, \u{41} with u or v, and \101 without. null when an escape is not a code
function codeAt(
  rest: string,
  unicode: boolean,
  inClass = false
): { text: string; name: string } | null {
  const hex = /^\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2}))/.exec(rest)
  if (hex && (unicode || !hex[1])) {
    return { text: hex[0], name: codeName(parseInt(hex[1] ?? hex[2] ?? hex[3], 16)) }
  }
  const control = (inClass && !unicode ? /^\\c(\w)/ : /^\\c([a-zA-Z])/).exec(rest)
  if (control) return { text: control[0], name: codeName(control[1].charCodeAt(0) % 32) }
  const octal = unicode ? null : /^\\([0-3][0-7]{0,2}|[4-7][0-7]?)/.exec(rest)
  return octal && octal[1] !== "0"
    ? { text: octal[0], name: codeName(parseInt(octal[1], 8)) }
    : null
}

// a set of characters, which cannot be the end of a range
const A_SET = /^\\(?:[dDwWsS]|[pP]\{)/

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

function explainClass(text: string, unicode: boolean): string {
  const inverted = text[1] === "^"
  const body = text.slice(inverted ? 2 : 1, -1)
  if (/^\[|&&|--/.test(body)) return "one character from this set"
  if (!body) return inverted ? "any character at all" : "nothing, so this never matches"
  const parts: string[] = []
  const singles = new Set<string>()
  const items: string[] = []
  for (let at = 0; at < body.length; at += items[items.length - 1].length) {
    const rest = body.slice(at)
    const property = unicode ? /^\\[pP]\{[^}]+\}/.exec(rest)?.[0] : undefined
    items.push(
      property ?? codeAt(rest, unicode, true)?.text ?? /^(?:\\(?!c)[\s\S]|[\s\S])/u.exec(rest)![0]
    )
  }
  const nameOf = (item: string) =>
    codeAt(item, unicode, true)?.name ??
    (item === " " ? "space" : item.length === 2 && item[0] === "\\" ? IN_CLASS[item[1]] : null)
  const plain = (item: string) => (item[0] === "\\" && item.length === 2 ? item[1] : item)
  const add = (item: string) => {
    const name = nameOf(item)
    if (name) parts.push(name)
    else if (/^\\[pP]\{/.test(item)) {
      parts.push(`${item[1] === "P" ? "anything but " : ""}Unicode ${item.slice(3, -1)}`)
    } else singles.add(plain(item))
  }
  for (let i = 0; i < items.length; i++) {
    const [from, dash, to] = items.slice(i, i + 3)
    if (dash !== "-" || to === undefined) {
      add(from)
      continue
    }
    // [\w-.] is \w, the dash and the dot
    if (A_SET.test(from) || A_SET.test(to)) [from, dash, to].forEach(add)
    else {
      const ends = [from, to].map((item) => nameOf(item) ?? plain(item))
      parts.push(RANGE_NAMES[`${from}-${to}`] ?? ends.join(" to "))
    }
    i += 2
  }
  // a lone full stop or comma would read as part of the sentence
  const loose = [...singles]
  const alone = loose.length === 1 && loose[0] !== '"' ? `"${loose[0]}"` : loose.join(" ")
  const all = [...parts, ...(alone ? [alone] : [])].join(", ")
  return inverted ? `any character except ${all}` : `one of ${all}`
}

const PROPERTIES: Record<string, string> = {
  L: "a letter, in any script",
  N: "a number, in any script",
  P: "punctuation, in any script",
  Lu: "a capital letter, in any script",
}

function propertyName(property: string): string {
  const script = /^(?:script|sc|scx|script_extensions)=(.+)$/i.exec(property)
  if (script) return `a character of the ${script[1]} script`
  return PROPERTIES[property] ?? `a character with the Unicode property ${property}`
}

function explainEscape(
  pattern: string,
  at: number,
  { unicode, groups, named }: Context
): { text: string; says: string; literal?: string } {
  const rest = pattern.slice(at)
  const property = unicode ? /^\\([pP])\{([^}]+)\}/.exec(rest) : null
  if (property) {
    const not = property[1] === "P" ? "anything but " : ""
    return { text: property[0], says: `${not}${propertyName(property[2])}` }
  }
  const name = unicode || named ? /^\\k<([^>]+)>/.exec(rest) : null
  if (name) return { text: name[0], says: `the same text group ${name[1]} matched` }
  const back = /^\\([1-9]\d*)/.exec(rest)
  if (back && (unicode || Number(back[1]) <= groups)) {
    return { text: back[0], says: `the same text group ${back[1]} matched` }
  }
  const code = codeAt(rest, unicode)
  if (code) return { text: code.text, says: `the character ${code.name}` }
  const char = rest[1] ?? ""
  // \c without a letter behind it is a backslash and then a c
  if (char === "c") return { text: "\\", says: quote("\\"), literal: "\\" }
  const says = ESCAPES[char]
  return says
    ? { text: rest.slice(0, 2), says }
    : { text: rest.slice(0, 2), says: quote(char), literal: char }
}

function contextOf(pattern: string, flags: string): Context {
  const outside = pattern.replace(/\\[\s\S]|\[(?:[^\]\\]|\\[\s\S])*\]/g, "")
  const named = outside.match(/\(\?<(?![=!])/g)?.length ?? 0
  const plain = outside.match(/\((?!\?)/g)?.length ?? 0
  return { unicode: /[uv]/.test(flags), groups: named + plain, named: named > 0 }
}

const ASTRAL = /[\u{10000}-\u{10ffff}]/u

// \p{L} and an emoji are read in pieces without the u flag, which is rarely what was meant
function unicodeHint(pattern: string, steps: readonly RegexStep[]): string | null {
  const escape = [...pattern.matchAll(/\\\\|(\\(?:[pP]\{[^}]+\}|u\{[\da-fA-F]+\}))/g)].find(
    (match) => match[1]
  )
  if (escape) {
    const [, code] = escape
    return code[1] === "u"
      ? `Without the u flag, ${code} is not a character code. Tick u to match that character.`
      : `Without the u flag, ${code} is only the plain text ${code.slice(1)}. Tick u to match by Unicode property.`
  }
  const split = steps.find(
    ({ text }) => ASTRAL.test(text) && (text[0] === "[" || /[*+?}]$/.test(text))
  )
  return split
    ? `Without the u flag, ${ASTRAL.exec(split.text)![0]} counts as two characters and ${split.text} takes it apart. Tick u to keep it whole.`
    : null
}

/** a valid pattern in words, one part at a time */
export function explainRegex(pattern: string, flags = ""): RegexExplanation {
  const steps: RegexStep[] = []
  const groups: Array<string | null> = []
  const unusual = new Set<string>()
  let nested: string | null = null
  let at = 0
  const context = contextOf(pattern, flags)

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
        says = explainClass(text, context.unicode)
      } else if (char === "\\") {
        const escape = explainEscape(pattern, at, context)
        ;({ text, says } = escape)
        plain = escape.literal
        if (says.startsWith("the same text")) unusual.add("backreferences")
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
  const needsUnicode = context.unicode ? null : unicodeHint(pattern, steps)
  return { steps, groups, nested, unusual: [...unusual], needsUnicode }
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
): { pattern: string; flags: string; note: string | null } | null {
  let extra = ""
  let note: string | null = null
  // pcre takes these names too, but python has no other
  const python = /\(\?P[<=]/.test(pattern)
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
    .replace(/(\\\\)|\\Z/g, (whole, escaped) => {
      if (escaped) return escaped
      note = python
        ? "\\Z is read as in Python, as the very end of the text. In PCRE and Java it also allows a line break after it."
        : "\\Z is read as in PCRE and Java, where a line break may follow it. In Python it is the very end of the text."
      return python ? "(?![\\s\\S])" : "(?=\\n?(?![\\s\\S]))"
    })
    .replace(/(\\\\)|\\z/g, (whole, escaped) => escaped ?? (perLine ? "(?![\\s\\S])" : "$"))
  if (next === pattern) return null
  const merged = [...new Set(flags + extra)].join("")
  return { pattern: next, flags: merged, note }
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
