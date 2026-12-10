import { cn } from '@/lib/class-names'

export function FeishuGlyph({ className }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('size-4 shrink-0', className)}
    >
      <path
        d="M4.2 5.4L11.5 9.8L18.9 5.9C19.5 5.6 20.1 6.2 19.7 6.8L14.4 15.9C12.8 18.6 9.3 19.6 6.6 18L4.2 16.5C3.8 16.2 3.5 15.8 3.5 15.2V6.1C3.5 5.4 3.8 5.1 4.2 5.4Z"
        fill="currentColor"
        fillOpacity="0.9"
      />
      <path d="M11.5 9.8L19.7 6.8L15.6 13.8L11.5 9.8Z" fill="currentColor" fillOpacity="0.45" />
    </svg>
  )
}
