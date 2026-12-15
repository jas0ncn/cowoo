import { TooltipProvider } from '@/components/ui/tooltip'
import { useThreadArtifactsStore } from '@/state/thread-artifacts-store'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ARTIFACTS_DRAWER_ID, FloatingArtifactsDrawer } from './FloatingArtifactsDrawer'

const readPreference = vi.hoisted(() => {
  const getItem = vi.fn<(key: string) => string | null>()
  vi.stubGlobal('localStorage', { getItem })
  return getItem
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({ t: (key: string) => key })
}))

vi.mock('@/state/thread-artifacts-store', async (importOriginal) => {
  const store = await importOriginal<typeof import('@/state/thread-artifacts-store')>()
  return { ...store, useThreadArtifactsStore: vi.fn(store.useThreadArtifactsStore) }
})

function renderDrawer(open: boolean, pendingDirect = false) {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(FloatingArtifactsDrawer, {
        projectId: 'project',
        threadId: 'thread',
        open,
        pendingDirect
      })
    )
  )
}

function renderTrigger(open: boolean, pendingDirect = false) {
  const trigger = new RegExp(
    `<button\\b[^>]*aria-controls="${ARTIFACTS_DRAWER_ID}"[^>]*>.*?</button>`
  ).exec(renderDrawer(open, pendingDirect))?.[0]
  if (!trigger) throw new Error('Artifacts drawer trigger is missing')
  return trigger
}

it.each([
  { count: 0, open: false, text: undefined },
  { count: 4, open: true, text: '4' },
  { count: 99, open: false, text: '99' },
  { count: 100, open: true, text: '99+' }
])('renders the toolbar count and active state for $count items', ({ count, open, text }) => {
  vi.mocked(useThreadArtifactsStore).mockReturnValueOnce({ badge: count })
  const trigger = renderTrigger(open)
  expect(trigger).toContain('titlebar-no-drag')
  expect(trigger).toContain(`data-active="${open}"`)
  expect(trigger).toContain(`aria-expanded="${open}"`)
  expect(trigger).toContain(count > 0 ? 'h-6 px-2' : 'size-6')
  expect(trigger.match(/<span class="[^"]*tabular-nums[^"]*">([^<]+)<\/span>/)?.[1]).toBe(text)
})

it('keeps a pending direct chat trigger compact and hides its count', () => {
  vi.mocked(useThreadArtifactsStore).mockReturnValueOnce({ badge: 4 })
  const trigger = renderTrigger(false, true)
  expect(trigger).toContain('disabled=""')
  expect(trigger).toContain('size-6')
  expect(trigger).not.toContain('tabular-nums')
})

it('excludes the drawer body from the native titlebar drag region in both modes', () => {
  for (const pinned of [false, true]) {
    readPreference.mockImplementation((key) =>
      key === 'cowoo.artifactsDrawer.pinned' ? String(pinned) : null
    )
    const html = renderDrawer(true)
    const drawer = new RegExp(`<nav\\b[^>]*id="${ARTIFACTS_DRAWER_ID}"[^>]*>`).exec(html)?.[0]
    expect(drawer).toContain(`data-pinned="${pinned}"`)
    expect(drawer).toMatch(/class="[^"]*\btitlebar-no-drag\b/)
  }
})
