import { cn } from '@/lib/class-names'

export function StayAwakeCoffeeIcon({
  active,
  justActivated = false,
  className
}: {
  readonly active: boolean
  readonly justActivated?: boolean
  readonly className?: string
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      aria-hidden="true"
      className={cn('size-3.5 shrink-0', justActivated && 'stay-awake-pop', className)}
    >
      {active && (
        <>
          <path
            d="M3.6 7.8h6.3v2.35a2.65 2.65 0 0 1-2.65 2.65h-1A2.65 2.65 0 0 1 3.6 10.15V7.8Z"
            fill="var(--brand)"
            fillOpacity="0.28"
          />
          <path
            d="M5.25 4.9c0-.72.55-.98.55-1.7"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            className="stay-awake-steam stay-awake-steam-1"
          />
          <path
            d="M8.15 4.9c0-.72.55-.98.55-1.7"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
            className="stay-awake-steam stay-awake-steam-2"
          />
        </>
      )}
      <path
        d="M3 6.5h7.5v3.75a3.25 3.25 0 0 1-3.25 3.25h-1A3.25 3.25 0 0 1 3 10.25V6.5Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10.5 7.5h1.2a1.65 1.65 0 0 1 0 3.3H10.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M2.25 14.5h9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  )
}
