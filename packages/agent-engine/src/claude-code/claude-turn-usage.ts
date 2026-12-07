import type { TokenUsage } from '@cowoo/shared'

/** Maps an Anthropic usage block; cache writes still occupy context, so they count as input. */
export function claudeTurnUsage(
  usage: Record<string, unknown> | undefined,
  totalCostUsd: unknown
): TokenUsage {
  const count = (key: string) => (typeof usage?.[key] === 'number' ? usage[key] : undefined)
  const input = count('input_tokens')
  const cacheRead = count('cache_read_input_tokens')
  const output = count('output_tokens')
  const inputTokens =
    input === undefined ? undefined : input + (count('cache_creation_input_tokens') ?? 0)
  return {
    inputTokens,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    ...(inputTokens !== undefined && {
      contextTokens: inputTokens + (cacheRead ?? 0) + (output ?? 0)
    }),
    costUsd: typeof totalCostUsd === 'number' ? totalCostUsd : undefined
  }
}
