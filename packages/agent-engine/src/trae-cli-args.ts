import { splitCliArgs } from './cli-arg-parser.js'

export function traeConfigArgs(extra: string, includeLoginFlags = false): string[] {
  const result: string[] = []
  const args = splitCliArgs(extra)
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!
    const separator = token.indexOf('=')
    const flag = separator === -1 ? token : token.slice(0, separator)
    if (flag === '-c' || flag === '--config') {
      const value = separator === -1 ? args[index + 1] : token.slice(separator + 1)
      if (separator === -1) index += 1
      if (value && !value.startsWith('-') && !/^features\.memories\s*=/i.test(value)) {
        result.push('-c', value)
      }
      continue
    }
    if (flag === '-p' || flag === '--profile') {
      const value = separator === -1 ? args[index + 1] : token.slice(separator + 1)
      if (separator === -1) index += 1
      if (value && !value.startsWith('-')) result.push('--profile', value)
      continue
    }
    if (!includeLoginFlags) continue
    if (flag === '--personal' || flag === '--enterprise' || flag === '--from-app') {
      result.push(flag)
      continue
    }
    if (flag === '--app-data-dir') {
      const value = separator === -1 ? args[index + 1] : token.slice(separator + 1)
      if (separator === -1) index += 1
      if (value && !value.startsWith('-')) result.push('--app-data-dir', value)
    }
  }
  return result
}
