import { Entity } from "@/components/net/entity"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { TRICK_LABEL, defang } from "@/lib/lookalike"
import { cn } from "@/lib/utils"
import type { Registered } from "./scan"

// a narrow page gets the same facts under the name, so none hides behind a sideways scroll
const WIDE = "hidden @4xl:table-cell"
const UNKNOWN = "Could not check"
const NO_ADDRESS = "No address"

export function NameTable({ items }: { items: readonly Registered[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead className={cn(WIDE, "text-right")}>Similarity</TableHead>
          <TableHead className={WIDE}>Mail</TableHead>
          <TableHead className={WIDE}>Points to</TableHead>
          <TableHead className={WIDE}>Name servers</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.domain} className="align-top">
            <TableCell className="align-top whitespace-normal @4xl:min-w-52">
              <span className="flex items-start justify-between gap-1">
                <span className="min-w-0 flex-1">
                  <Entity value={item.domain}>{item.display}</Entity>
                  {item.display !== item.domain && (
                    <span className="text-muted-foreground block font-mono text-xs break-all">
                      {item.domain}
                    </span>
                  )}
                  <span className="text-muted-foreground block text-xs">
                    {TRICK_LABEL[item.trick]}
                    {item.registrable !== item.domain && `, inside ${item.registrable}`}
                    <span className="@4xl:hidden">, {item.similarity}% similar</span>
                  </span>
                  {item.relation && (
                    <span className="block text-xs text-pretty">
                      {item.relation.sameOwner && (
                        <span className="font-medium">Probably the same owner. </span>
                      )}
                      {item.relation.reason}.
                    </span>
                  )}
                  <span className="mt-1.5 grid grid-cols-2 gap-x-3 text-xs @4xl:hidden">
                    <span className="min-w-0">
                      <Mail item={item} />
                    </span>
                    <span className="min-w-0">
                      <Several
                        values={item.addresses}
                        empty={item.partial ? UNKNOWN : NO_ADDRESS}
                      />
                    </span>
                    {item.parked && (
                      <span className="col-span-2 mt-1">Likely parked, {item.parked}</span>
                    )}
                  </span>
                </span>
                <CopyButton
                  value={defang(item.domain)}
                  label={`defanged ${item.domain}`}
                  size="icon-sm"
                />
              </span>
            </TableCell>
            <TableCell className={cn(WIDE, "tabular text-right align-top font-mono")}>
              {item.similarity}%
            </TableCell>
            <TableCell className={cn(WIDE, "align-top")}>
              <Mail item={item} />
            </TableCell>
            <TableCell className={cn(WIDE, "min-w-40 align-top whitespace-normal")}>
              <Several values={item.addresses} empty={item.partial ? UNKNOWN : NO_ADDRESS} />
            </TableCell>
            <TableCell className={cn(WIDE, "align-top")}>
              {item.nameservers.length === 0 && (
                <span className="text-muted-foreground">Not answering</span>
              )}
              {item.parked && <span className="block">Likely parked, {item.parked}</span>}
              <span className="text-muted-foreground font-mono text-xs">
                {item.nameservers.slice(0, 2).map((name) => (
                  <span key={name} className="block">
                    {name}
                  </span>
                ))}
              </span>
              <More count={item.nameservers.length - 2} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function Mail({ item }: { item: Registered }) {
  if (item.mail.length > 0) {
    return (
      <>
        <span className="font-medium">Accepts mail</span>
        <span className="text-muted-foreground block max-w-48 truncate font-mono text-xs">
          {item.mail[0]}
        </span>
        <More count={item.mail.length - 1} />
      </>
    )
  }
  if (item.partial) return <span className="text-muted-foreground">{UNKNOWN}</span>
  return (
    <span className="text-muted-foreground">
      {item.refusesMail ? "Refuses mail" : "No mail server"}
    </span>
  )
}

function Several({ values, empty }: { values: readonly string[]; empty: string }) {
  if (values.length === 0) return <span className="text-muted-foreground">{empty}</span>
  return (
    <>
      {values.slice(0, 2).map((value) => (
        <span key={value} className="block text-xs">
          <Entity value={value} />
        </span>
      ))}
      <More count={values.length - 2} />
    </>
  )
}

function More({ count }: { count: number }) {
  if (count <= 0) return null
  return <span className="text-muted-foreground block text-xs">and {count} more</span>
}
