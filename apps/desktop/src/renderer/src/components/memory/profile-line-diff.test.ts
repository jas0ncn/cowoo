import { expect, it } from 'vitest'
import { diffProfileLines } from './profile-line-diff'

it('marks removed and added profile lines against the current version', () => {
  const diff = diffProfileLines(
    '# Profile\n- Old preference\n- Shared',
    '# Profile\n- New preference\n- Shared'
  )
  expect(diff.filter((line) => line.kind === 'removed').map((line) => line.text)).toEqual([
    '- Old preference'
  ])
  expect(diff.filter((line) => line.kind === 'added').map((line) => line.text)).toEqual([
    '- New preference'
  ])
  expect(diffProfileLines('# Profile\n- Same', '# Profile\r\n- Same')).toEqual([
    { kind: 'same', text: '# Profile' },
    { kind: 'same', text: '- Same' }
  ])
})
