import { preferencePages } from './WooPreferenceFields'

export function WooStepProgress({ step }: { step: number }) {
  return (
    <div aria-hidden className="flex gap-1">
      {Array.from({ length: preferencePages.length + 2 }, (_, i) => (
        <span
          key={i}
          className={
            i === step
              ? 'h-1.5 w-4 rounded-full bg-primary'
              : 'size-1.5 rounded-full bg-muted-foreground/25'
          }
        />
      ))}
    </div>
  )
}
