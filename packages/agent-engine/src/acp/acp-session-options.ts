export interface AcpModelChoice {
  value: string
  name: string
  description?: string
}

export interface AcpConfigOption {
  id: string
  category?: string
  type?: string
  currentValue?: string
  options?: (AcpModelChoice | { group: string; options: AcpModelChoice[] })[]
}

export interface AcpSessionOptions {
  models?: {
    currentModelId?: string
    availableModels?: { modelId: string; name?: string; description?: string }[]
  }
  configOptions?: AcpConfigOption[]
}

const ACP_EFFORT_VALUES = new Set([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'extra-high',
  'max',
  'ultra'
])

export function acpOptionChoices(option?: AcpConfigOption): AcpModelChoice[] {
  return (option?.options ?? []).flatMap((item) => ('group' in item ? item.options : [item]))
}

export function acpEffortLevels(option?: AcpConfigOption): string[] {
  if (!option) return []
  const values = acpOptionChoices(option).flatMap((choice) =>
    choice.value && choice.value !== 'default' ? [choice.value] : []
  )
  if (!values.length) return []
  if (option.id !== 'effort' && !values.some((value) => ACP_EFFORT_VALUES.has(value))) return []
  return values
}

export function acpModelOption(session?: AcpSessionOptions) {
  return session?.configOptions?.find(
    (option) => option.category === 'model' || option.id === 'model'
  )
}

export function acpThoughtLevelOptionFrom(
  options: readonly AcpConfigOption[] | undefined
): AcpConfigOption | undefined {
  let best: AcpConfigOption | undefined
  let bestCount = 0
  for (const option of options ?? []) {
    if (
      option.category !== 'thought_level' &&
      option.id !== 'effort' &&
      option.id !== 'thought_level'
    ) {
      continue
    }
    const count = acpEffortLevels(option).length
    if (count > bestCount) {
      best = option
      bestCount = count
    }
  }
  return best
}

export function acpThoughtLevelOption(session?: AcpSessionOptions) {
  return acpThoughtLevelOptionFrom(session?.configOptions)
}
