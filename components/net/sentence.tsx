import { Entity } from "@/components/net/entity"
import { cn } from "@/lib/utils"

// an answer with its figures and links marked. screen readers and saved copies get the plain text
export type Piece = string | { strong: string } | { entity: string }

export const plain = (pieces: readonly Piece[]): string =>
  pieces
    .map((piece) =>
      typeof piece === "string" ? piece : "strong" in piece ? piece.strong : piece.entity
    )
    .join("")

export function Sentence({ pieces }: { pieces: readonly Piece[] }) {
  return pieces.map((piece, index) =>
    typeof piece === "string" ? (
      piece
    ) : "strong" in piece ? (
      <strong key={index} className="tabular font-semibold break-words">
        {piece.strong}
      </strong>
    ) : (
      <Entity
        key={index}
        value={piece.entity}
        // a short prefix split over two lines reads as two addresses
        className={cn("text-base", piece.entity.length <= 24 && "whitespace-nowrap")}
      />
    )
  )
}
