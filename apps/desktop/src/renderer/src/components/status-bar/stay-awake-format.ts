export function formatStayAwakeDuration(startedAt: number | null, now: number): string {
  if (startedAt === null) return '<1m'
  const elapsedMinutes = Math.max(0, Math.floor((now - startedAt) / 60_000))
  if (elapsedMinutes < 1) return '<1m'
  const hours = Math.floor(elapsedMinutes / 60)
  const minutes = elapsedMinutes % 60
  if (hours === 0) return `${minutes}m`
  if (minutes === 0) return `${hours}h`
  return `${hours}h ${minutes}m`
}
