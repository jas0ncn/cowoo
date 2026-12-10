import { describe, expect, it } from 'vitest'
import type { AgentSkillSummary } from '@cowoo/shared'
import {
  matchAgentSkillSlugs,
  matchAgentSkillTriggers,
  matchSkillPathGlob
} from './skill-trigger-matcher.js'

const sampleSkills: AgentSkillSummary[] = [
  {
    slug: 'order-smoke-test',
    name: 'Order Smoke Test',
    description: 'Cross-repo verification checklist for checkout and order-svc changes.',
    triggers: {
      keywords: ['checkout', 'smoke test'],
      paths: ['order-svc/src/checkout/**', 'shop-fe/src/checkout/*.tsx']
    }
  },
  {
    slug: 'sqlite-migrations',
    name: 'SQLite Migrations',
    description: 'Schema migration safety checks.',
    triggers: {
      paths: ['packages/*/src/**/migrate-*.ts', '**/cowoo-database.ts']
    }
  },
  {
    slug: 'manual-only',
    name: 'Manual Only',
    description: 'No automatic triggers.'
  }
]

describe('skill-trigger-matcher', () => {
  it('matches triggers.keywords case-insensitively', () => {
    const matches = matchAgentSkillTriggers({
      skills: sampleSkills,
      messageText: 'Please run a SMOKE TEST on the cart flow.'
    })

    expect(matches).toHaveLength(1)
    expect(matches[0]?.skill.slug).toBe('order-smoke-test')
    expect(matches[0]?.matchedKeywords).toEqual(['smoke test'])
    expect(matches[0]?.matchedPaths).toEqual([])
  })

  it('matches triggers.paths globs with * and ** across repo paths', () => {
    expect(matchSkillPathGlob('order-svc/src/checkout/**', 'order-svc/src/checkout/pay.ts')).toBe(
      true
    )
    expect(
      matchSkillPathGlob('order-svc/src/checkout/**', './order-svc/src/checkout/steps/confirm.ts')
    ).toBe(true)
    expect(
      matchSkillPathGlob('order-svc/src/checkout/**', 'order-svc/src/checkout-v2/pay.ts')
    ).toBe(false)

    expect(matchSkillPathGlob('shop-fe/src/checkout/*.tsx', 'shop-fe/src/checkout/Cart.tsx')).toBe(
      true
    )
    expect(
      matchSkillPathGlob('shop-fe/src/checkout/*.tsx', 'shop-fe/src/checkout/nested/Cart.tsx')
    ).toBe(false)

    expect(
      matchSkillPathGlob('packages/*/src/**/migrate-*.ts', 'packages/daemon/src/migrate-core.ts')
    ).toBe(true)
    expect(
      matchSkillPathGlob(
        'packages/*/src/**/migrate-*.ts',
        'packages/daemon/src/db/nested/migrate-growth.ts'
      )
    ).toBe(true)
    expect(
      matchSkillPathGlob('packages/*/src/**/migrate-*.ts', 'packages/a/b/src/migrate-growth.ts')
    ).toBe(false)

    expect(matchSkillPathGlob('**/cowoo-database.ts', 'cowoo-database.ts')).toBe(true)
    expect(
      matchSkillPathGlob('**/cowoo-database.ts', 'packages\\daemon\\src\\db\\cowoo-database.ts')
    ).toBe(true)
  })

  it('returns matching skill slugs across keywords and active paths', () => {
    const slugs = matchAgentSkillSlugs({
      skills: sampleSkills,
      messageText: 'Update checkout pricing',
      activePaths: ['packages/daemon/src/db/migrate-agent-growth.ts']
    })

    expect(slugs).toEqual(['order-smoke-test', 'sqlite-migrations'])
  })

  it('returns empty matches when neither messageText nor activePaths trigger any skill', () => {
    const slugs = matchAgentSkillSlugs({
      skills: sampleSkills,
      messageText: 'Update README formatting',
      activePaths: ['docs/README.md']
    })

    expect(slugs).toEqual([])
  })
})
