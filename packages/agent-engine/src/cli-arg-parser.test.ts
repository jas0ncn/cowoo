import { describe, expect, it } from 'vitest'
import { splitCliArgs, toSdkExtraArgsRecord } from './cli-arg-parser.js'

describe('cli-arg-parser', () => {
  it('splits quoted and escaped CLI arguments safely', () => {
    expect(splitCliArgs('--verbose --header "X-Test: a b" --tag \'foo bar\'')).toEqual([
      '--verbose',
      '--header',
      'X-Test: a b',
      '--tag',
      'foo bar'
    ])
    expect(splitCliArgs('   ')).toEqual([])
  })

  it('converts --flag tokens to SDK extraArgs record', () => {
    expect(toSdkExtraArgsRecord(['--verbose', '--effort=high', '--model-alias', 'fast'])).toEqual({
      verbose: null,
      effort: 'high',
      'model-alias': 'fast'
    })
  })
})
