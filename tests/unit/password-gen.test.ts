import { describe, expect, it } from "vitest"
import { toCsv } from "@/lib/csv"
import {
  buildCharset,
  characterClasses,
  CHARS,
  crackTime,
  EmptyCharsetError,
  generatePassphrase,
  generatePassword,
  generatePin,
  isCommonPin,
  passphraseBits,
  passwordBits,
  strengthOf,
  uniformIndex,
  type PasswordOptions,
} from "@/lib/password-gen"
import { EFF_WORDS } from "@/lib/eff-words"

const base: PasswordOptions = {
  length: 16,
  uppercase: true,
  lowercase: true,
  numbers: true,
  symbols: true,
  excludeAmbiguous: false,
  excludeSimilar: false,
}

describe("exclusions remove every occurrence", () => {
  it("strips all similar characters, not just the first", () => {
    const charset = buildCharset({ ...base, excludeSimilar: true })
    for (const c of CHARS.similar) expect(charset).not.toContain(c)
  })

  it("strips all ambiguous characters", () => {
    const charset = buildCharset({ ...base, excludeAmbiguous: true })
    for (const c of CHARS.ambiguous) expect(charset).not.toContain(c)
  })

  it("removes both duplicated symbols when a class contains one twice", () => {
    // "." and "," appear in both the symbol pool and the ambiguous list
    const charset = buildCharset({ ...base, excludeAmbiguous: true })
    expect(charset).not.toMatch(/[.,]/)
  })

  it("returns an empty charset instead of silently substituting one", () => {
    expect(
      buildCharset({
        ...base,
        uppercase: false,
        lowercase: false,
        numbers: false,
        symbols: false,
      })
    ).toBe("")
    // digits survive both exclusions, but digits-only with similar excluded must shrink, not reset
    const digits = buildCharset({ ...base, uppercase: false, lowercase: false, symbols: false })
    expect(digits).toBe(CHARS.numbers)
    const digitsFiltered = buildCharset({
      ...base,
      uppercase: false,
      lowercase: false,
      symbols: false,
      excludeSimilar: true,
    })
    expect(digitsFiltered).toBe("23456789")
  })

  it("never yields duplicate characters", () => {
    const charset = buildCharset(base)
    expect(new Set(charset).size).toBe(charset.length)
  })
})

describe("empty charset is an error, not silent fallback", () => {
  it("throws EmptyCharsetError", () => {
    const options = {
      ...base,
      uppercase: false,
      lowercase: false,
      numbers: false,
      symbols: false,
    }
    expect(() => generatePassword(options)).toThrow(EmptyCharsetError)
  })

  it("entropy is 0, never -Infinity", () => {
    const none = { ...base, uppercase: false, lowercase: false, numbers: false, symbols: false }
    expect(passwordBits(none)).toBe(0)
  })
})

describe("entropy counts the passwords that can really come out", () => {
  it("is length times log2 of the set when only one class is used", () => {
    const digits = { ...base, uppercase: false, lowercase: false, symbols: false, length: 10 }
    expect(passwordBits(digits)).toBeCloseTo(10 * Math.log2(10), 10)
  })

  it("matches a brute force count when every class has to appear", () => {
    // ten digits and two symbols: all of them, less the ones with no symbol or no digit
    const small: PasswordOptions = {
      ...base,
      length: 3,
      uppercase: false,
      lowercase: false,
      symbolSet: "!?",
    }
    expect(characterClasses(small)).toEqual([CHARS.numbers, "!?"])
    expect(passwordBits(small)).toBeCloseTo(Math.log2(12 ** 3 - 10 ** 3 - 2 ** 3), 10)
  })

  it("shrinks when exclusions shrink the set, and stays finite at the longest", () => {
    expect(passwordBits({ ...base, excludeSimilar: true })).toBeLessThan(passwordBits(base))
    const long = passwordBits({ ...base, length: 128 })
    expect(long).toBeGreaterThan(820)
    expect(long).toBeLessThan(128 * Math.log2(88))
  })
})

describe("every ticked class is in the password", () => {
  it("even at the shortest length", () => {
    for (let i = 0; i < 300; i++) {
      const password = generatePassword({ ...base, length: 4 })
      expect(password).toMatch(/[A-Z]/)
      expect(password).toMatch(/[a-z]/)
      expect(password).toMatch(/\d/)
      expect(password).toMatch(/[^A-Za-z0-9]/)
      expect(password).toHaveLength(4)
    }
  })

  it("draws only from the symbols that were allowed", () => {
    const options: PasswordOptions = { ...base, symbolSet: "-_ aé-" }
    expect(characterClasses(options)[3]).toBe("-_")
    for (let i = 0; i < 50; i++) expect(generatePassword(options)).toMatch(/^[\w-]+$/)
  })
})

describe("passphrases", () => {
  const words = EFF_WORDS.split(" ")

  it("uses the whole eff list: 7776 different words", () => {
    expect(words).toHaveLength(7776)
    expect(new Set(words).size).toBe(7776)
    expect(words[0]).toBe("abacus")
    expect(words.at(-1)).toBe("zoom")
  })

  it("draws words, capitals, a digit and a separator", () => {
    const phrase = generatePassphrase(words, {
      words: 5,
      separator: ".",
      capitalize: true,
      digit: true,
    })
    const parts = phrase.split(".")
    expect(parts).toHaveLength(5)
    expect(parts.filter((part) => /\d$/.test(part))).toHaveLength(1)
    for (const part of parts) {
      expect(part).toMatch(/^[A-Z]/)
      expect(words).toContain(part.replace(/\d$/, "").toLowerCase())
    }
  })

  it("counts entropy per word, and the digit by its value and place", () => {
    const plain = { words: 6, separator: "-", capitalize: true, digit: false }
    expect(passphraseBits(7776, plain)).toBeCloseTo(77.55, 2)
    expect(passphraseBits(7776, { ...plain, digit: true })).toBeCloseTo(77.55 + Math.log2(60), 2)
  })
})

describe("pins", () => {
  it("skips the ones people try first", () => {
    for (const pin of [
      "0000",
      "1212",
      "1234",
      "9876",
      "1987",
      "2024",
      "2580",
      "111111",
      "123456",
    ]) {
      expect(isCommonPin(pin), pin).toBe(true)
    }
    for (const pin of ["4071", "8391", "120394"]) expect(isCommonPin(pin), pin).toBe(false)
    for (let i = 0; i < 200; i++) {
      const pin = generatePin(4)
      expect(pin).toMatch(/^\d{4}$/)
      expect(isCommonPin(pin)).toBe(false)
    }
  })
})

describe("time to guess", () => {
  it("is half the space divided by the rate, in words", () => {
    expect(crackTime(1, 1)).toBe("1 second")
    expect(crackTime(13.3, 10)).toBe("8 minutes")
    expect(crackTime(40, 2e12)).toBe("less than a second")
    expect(crackTime(77.55, 2e12)).toBe("1,800 years")
    expect(crackTime(100, 2e12)).toBe("10 billion years")
    expect(crackTime(300, 10)).toMatch(/longer than the universe/)
  })

  it("does not call a short password strong", () => {
    expect(strengthOf(passwordBits({ ...base, length: 6 })).label).toBe("Weak")
    expect(strengthOf(passwordBits({ ...base, length: 16 })).label).toBe("Strong")
  })
})

describe("uniformIndex rejects instead of folding", () => {
  it("discards draws in the biased tail", () => {
    // size 3: limit = floor(2^32/3)*3 = 4294967295, which must be rejected and the next draw used
    const draws = [4294967295, 7]
    let i = 0
    const index = uniformIndex(3, (buffer) => {
      buffer[0] = draws[i++]
    })
    expect(index).toBe(1)
    expect(i).toBe(2)
  })

  it("uses a draw below the limit directly", () => {
    expect(uniformIndex(10, (buffer) => (buffer[0] = 43))).toBe(3)
  })

  it("is deterministic for a single-character charset", () => {
    let calls = 0
    expect(
      uniformIndex(1, () => {
        calls++
      })
    ).toBe(0)
    expect(calls).toBe(0)
  })

  it("rejects a non-positive size", () => {
    expect(() => uniformIndex(0)).toThrow()
  })

  it("stays in range across many real crypto draws", () => {
    for (let i = 0; i < 5000; i++) {
      const index = uniformIndex(26)
      expect(index).toBeGreaterThanOrEqual(0)
      expect(index).toBeLessThan(26)
    }
  })
})

describe("generated passwords are uniform over the charset", () => {
  it("passes a chi-square goodness-of-fit test against crypto.getRandomValues", () => {
    const options: PasswordOptions = { ...base, length: 200 }
    const charset = buildCharset(options)
    const counts = new Map<string, number>([...charset].map((c) => [c, 0]))

    const draws = 400
    for (let i = 0; i < draws; i++) {
      for (const char of generatePassword(options)) {
        counts.set(char, (counts.get(char) ?? 0) + 1)
      }
    }

    const total = draws * options.length
    const expected = total / charset.length
    let chiSquare = 0
    for (const count of counts.values()) {
      chiSquare += Math.pow(count - expected, 2) / expected
    }

    // df = 87 for the 88-character charset, 0.999 critical ~144, so this flakes 1 run in 1000
    expect(charset.length).toBe(88)
    expect(chiSquare).toBeLessThan(144)
    // every character must actually be reachable
    expect([...counts.values()].every((c) => c > 0)).toBe(true)
  })

  it("goes into a csv file as it is, where other text gets a guard against formulas", () => {
    const rows = [["=1+1"], ["-x"], ["@a"], ['a,"b']]
    expect(toCsv(["Password"], rows, ["Password"])).toBe(
      'Password\r\n=1+1\r\n-x\r\n@a\r\n"a,""b"\r\n'
    )
    expect(toCsv(["Password"], rows)).toContain("'=1+1")
  })

  it("honours the requested length and charset", () => {
    const options: PasswordOptions = { ...base, length: 32, symbols: false, excludeSimilar: true }
    const charset = buildCharset(options)
    const password = generatePassword(options)
    expect(password).toHaveLength(32)
    for (const c of password) expect(charset).toContain(c)
  })
})
