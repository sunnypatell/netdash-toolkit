// rfc 4180 quoting, plus a guard against spreadsheet formula injection: a cell that opens with
// = + - @ (or a tab or carriage return) is evaluated by excel and sheets, so it gets a leading quote
const FORMULA = /^[=+\-@\t\r]/

// a bare negative number is data, not a formula
export const isFormula = (text: string) =>
  FORMULA.test(text) && !/^-\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text)

function cell(value: unknown, exact = false): string {
  let text = value == null ? "" : String(value)
  if (!exact && isFormula(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** `exact` names the columns that go without the guard, where one more character makes the value wrong */
export function toCsv(
  headers: readonly string[],
  rows: ReadonlyArray<readonly unknown[]>,
  exact: readonly string[] = []
): string {
  const lines = rows.map((row) => row.map((value, i) => cell(value, exact.includes(headers[i]))))
  return [headers.map((name) => cell(name)), ...lines]
    .map((line) => line.join(",") + "\r\n")
    .join("")
}

const CELL = /(?:"([^"]*(?:""[^"]*)*)"|([^,\r\n]*))(,|\r?\n|$)/g

// reads back what toCsv wrote, without the quote its guard put in front
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  for (const [, quoted, bare, end] of text.replace(/\r?\n$/, "").matchAll(CELL)) {
    row.push((quoted?.replaceAll('""', '"') ?? bare).replace(/^'(?=[=+\-@\t\r])/, ""))
    if (end === ",") continue
    rows.push(row)
    row = []
    if (end === "") break
  }
  return rows
}
