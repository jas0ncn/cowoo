import { expect, it } from 'vitest'
import { profileLanguage } from './user-profile-language.js'

const hint = (content: string) => profileLanguage([{ content }])
const chinese = '\u8bf7\u5148\u6d4b\u8bd5 Cowoo CLI'

it('counts notes across the full snapshot and ignores quoted code and URLs', () => {
  const content = chinese + ' `git log --oneline --all` https://example.org/path'
  expect(
    profileLanguage([{ content }, { content: chinese }, { content: 'English '.repeat(50) }])
  ).toBe('Chinese')
  expect(profileLanguage([{ content }, { content: 'Please use short notes.' }])).toBeNull()
  expect(profileLanguage([{ content: 'Keep `' + chinese + '` verbatim.' }])).toBeNull()
})

it('distinguishes kana from Han and does not default Latin prose to English', () => {
  expect(hint('\u5148\u306b\u78ba\u8a8d\u3057\u3066')).toBe('Japanese')
  expect(hint('\uac80\ud1a0\ud574 \uc8fc\uc138\uc694')).toBe('Korean')
  expect(hint('\u0e17\u0e14\u0e2a\u0e2d\u0e1a')).toBe('Thai')
  expect(hint('Prefiero respuestas breves.')).toBeNull()
  expect(hint('Use the term \u4e2d\u6587 in the label.')).toBeNull()
})
