import { describe, expect, it } from 'vitest'
import { buildLearnPrompt, extractDistillCommand, extractLearnCommand } from './learn-prompt.js'

describe('learn-prompt', () => {
  it('requires Out-of-Scope & Handoff Boundaries in IDENTITY.md and keeps the Domain Map out of specialist /learn', () => {
    const prompt = buildLearnPrompt('Backend', 'Learn the checkout service')

    expect(prompt).toContain('[Cowoo /learn task for "Backend"]')
    expect(prompt).toContain('Out-of-Scope & Handoff Boundaries')
    expect(prompt).toContain('cowoo agent update-identity --summary "<summary>" --stdin')
    expect(prompt).toContain('cowoo memory write index')
    expect(prompt).not.toContain('domain-map')
    expect(prompt).toContain('2. Run `cowoo agent update-identity --summary "<summary>" --stdin`')
  })

  it('instructs project managers to populate DOMAIN_MAP.md via cowoo domain-map write --stdin', () => {
    const prompt = buildLearnPrompt('Lead', 'Map the project repos', {
      isProjectManager: true
    })

    expect(prompt).toContain('cowoo domain-map read')
    expect(prompt).toContain('cowoo domain-map write --stdin')
    expect(prompt).toContain('DOMAIN_MAP.md')
    expect(prompt).toContain('Out-of-Scope & Handoff Boundaries')
  })

  it('focuses on refreshing stale or missing paths during incremental project manager /learn', () => {
    const prompt = buildLearnPrompt('Lead', 'Refresh stale domain map paths', {
      isProjectManager: true,
      incremental: true,
      missingPaths: ['order-svc/src/legacy-cart.ts', 'shop-fe/src/old-checkout/']
    })

    expect(prompt).toContain('incremental')
    expect(prompt).toContain('order-svc/src/legacy-cart.ts')
    expect(prompt).toContain('shop-fe/src/old-checkout/')
    expect(prompt).toContain('cowoo domain-map read')
    expect(prompt).toContain('cowoo domain-map write --stdin')
  })

  it('extracts /learn commands with optional mentions and focus', () => {
    expect(extractLearnCommand('/learn', ['Lead', 'FE'])).toBe(
      'Inspect the project workspace and define your role and key conventions.'
    )
    expect(extractLearnCommand('@FE /learn focus on checkout UI', ['Lead', 'FE'])).toBe(
      'focus on checkout UI'
    )
    expect(extractLearnCommand('<mention>@Lead</mention>, /learn map repos', ['Lead', 'FE'])).toBe(
      'map repos'
    )
    expect(extractLearnCommand('/learning something', ['Lead'])).toBeNull()
  })

  it('extracts /distill commands with optional focus and mentions', () => {
    expect(extractDistillCommand('/distill', ['Lead', 'FE'])).toEqual({})
    expect(extractDistillCommand('@FE /distill capture retry pitfalls', ['Lead', 'FE'])).toEqual({
      focus: 'capture retry pitfalls'
    })
    expect(extractDistillCommand('<mention>@FE</mention> /distill', ['Lead', 'FE'])).toEqual({})
    expect(extractDistillCommand('/distillery tour', ['FE'])).toBeNull()
    expect(extractDistillCommand('Please distill this later', ['FE'])).toBeNull()
  })
})
