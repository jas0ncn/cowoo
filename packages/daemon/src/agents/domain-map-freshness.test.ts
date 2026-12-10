import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkDomainMapFreshness, extractRepoRelativePaths } from './domain-map-freshness.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('extractRepoRelativePaths', () => {
  it('extracts deduplicated repo-relative paths and ignores URLs, flags, and absolute paths', () => {
    const markdown = [
      '# Project Domain Map',
      '',
      '- Checkout service: `order-svc/src/checkout/` and `./shop-fe/src/pages/cart.tsx`',
      '- Duplicate mention: `order-svc/src/checkout`',
      '- Docs URL: `https://example.com/order-svc/src/checkout`',
      '- Shell flags: `--filter`, `-rf`, `pnpm --filter @cowoo/daemon test`',
      '- Scoped package: `@cowoo/daemon`',
      '- Absolute paths: `/Users/dev/order-svc/src/index.ts`, `~/.cowoo/daemon.json`',
      '- Traversal & globs: `../secret/file.ts`, `order-svc/src/**/*.ts`',
      '- Root file with dot-slash: `./README.md`',
      '',
      '```bash',
      'cd `ignored/inside/fenced/block`',
      '```'
    ].join('\n')

    expect(extractRepoRelativePaths(markdown)).toEqual([
      'order-svc/src/checkout',
      'shop-fe/src/pages/cart.tsx',
      'README.md'
    ])
  })
})

describe('checkDomainMapFreshness', () => {
  it('verifies paths across mounted repos and triggers stale at >= 30% when totalPaths >= 3', async () => {
    const orderRepo = makeTempDir('cowoo-repo-order-')
    const shopRepo = makeTempDir('cowoo-repo-shop-')
    mkdirSync(join(orderRepo, 'src', 'checkout'), { recursive: true })
    mkdirSync(join(shopRepo, 'src', 'pages'), { recursive: true })
    writeFileSync(join(shopRepo, 'src', 'pages', 'cart.tsx'), 'export {}')

    const repos = [
      { name: 'order-svc', path: orderRepo },
      { name: 'shop-fe', path: shopRepo }
    ]

    const healthyMap = [
      '- `order-svc/src/checkout/`',
      '- `./shop-fe/src/pages/cart.tsx`',
      '- `order-svc/src/`'
    ].join('\n')
    const healthy = await checkDomainMapFreshness(healthyMap, repos, { now: () => 12345 })
    expect(healthy).toEqual({
      totalPaths: 3,
      missingPaths: [],
      staleRatio: 0,
      checkedAt: 12345,
      isStale: false
    })

    const staleMap = [
      '- `order-svc/src/checkout/`',
      '- `shop-fe/src/pages/cart.tsx`',
      '- `order-svc/src/deleted-module/`'
    ].join('\n')
    const stale = await checkDomainMapFreshness(staleMap, repos, { now: () => 23456 })
    expect(stale.totalPaths).toBe(3)
    expect(stale.missingPaths).toEqual(['order-svc/src/deleted-module'])
    expect(stale.staleRatio).toBeCloseTo(1 / 3)
    expect(stale.isStale).toBe(true)
    expect(stale.checkedAt).toBe(23456)
  })

  it('requires totalPaths >= 3 for ratio staleness unless a referenced repo was removed', async () => {
    const shopRepo = makeTempDir('cowoo-repo-shop-only-')
    mkdirSync(join(shopRepo, 'src'), { recursive: true })
    writeFileSync(join(shopRepo, 'src', 'app.ts'), 'export {}')

    const twoPaths = '- `shop-fe/src/app.ts`\n- `order-svc/src/missing.ts`'

    const withoutRemovedRepo = await checkDomainMapFreshness(twoPaths, [
      { name: 'shop-fe', path: shopRepo }
    ])
    expect(withoutRemovedRepo.totalPaths).toBe(2)
    expect(withoutRemovedRepo.missingPaths).toEqual(['order-svc/src/missing.ts'])
    expect(withoutRemovedRepo.isStale).toBe(false)

    const withRemovedRepo = await checkDomainMapFreshness(
      twoPaths,
      [{ name: 'shop-fe', path: shopRepo }],
      { previousRepoNames: ['shop-fe', 'order-svc'] }
    )
    expect(withRemovedRepo.isStale).toBe(true)

    const noReposRemaining = await checkDomainMapFreshness('- `shop-fe/src/app.ts`', [])
    expect(noReposRemaining.isStale).toBe(true)
  })
})
