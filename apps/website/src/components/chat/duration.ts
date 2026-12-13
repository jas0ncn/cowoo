export function duration(total: number): string {
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`
}
