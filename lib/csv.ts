// rfc 4180 quoting, plus a guard against spreadsheet formula injection: a cell that opens with
// = + - @ (or a tab or carriage return) is evaluated by excel and sheets, so it gets a leading quote
const FORMULA = /^[=+\-@\t\r]/

function cell(value: unknown): string {
  let text = value == null ? "" : String(value)
  // a bare negative number is data, not a formula
  if (FORMULA.test(text) && !/^-\d+(\.\d+)?$/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(headers: readonly string[], rows: ReadonlyArray<readonly unknown[]>): string {
  return [headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n"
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
