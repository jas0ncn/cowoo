interface AcpModelChoice {
  value: string
  name: string
  description?: string
}

interface AcpConfigOption {
  id: string
  category?: string
  currentValue?: string
  options?: (AcpModelChoice | { group: string; options: AcpModelChoice[] })[]
}

export interface AcpSessionOptions {
  models?: { currentModelId?: string }
  configOptions?: AcpConfigOption[]
}

export function acpModelOption(session?: AcpSessionOptions) {
  return session?.configOptions?.find(
    (option) => option.category === 'model' || option.id === 'model'
  )
}

export function acpThoughtLevelOption(session?: AcpSessionOptions) {
  return session?.configOptions?.find(
    (option) => option.category === 'thought_level' || option.id === 'effort'
  )
}
