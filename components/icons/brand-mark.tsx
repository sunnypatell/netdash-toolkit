// a traceroute that got there: the only coloured node is the one that answered
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 32" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 27 15 12l9 8L34 6"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="4" cy="27" r="3.5" fill="currentColor" />
      <circle cx="15" cy="12" r="3" fill="currentColor" />
      <circle cx="24" cy="20" r="3" fill="currentColor" />
      <circle cx="34" cy="6" r="5" className="fill-success" />
    </svg>
  )
}
