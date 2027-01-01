import { createHash, randomBytes } from 'node:crypto'

export const telegramChallengeLifetime = 10 * 60_000

export function telegramChallenge(kind: 'pair' | 'bind'): string {
  return kind + '_' + randomBytes(24).toString('base64url')
}

export function telegramChallengeDigest(code: string): string {
  return createHash('sha256').update(code).digest('hex')
}
