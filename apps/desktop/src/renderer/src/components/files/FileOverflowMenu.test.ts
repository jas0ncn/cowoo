import { TooltipProvider } from '@/components/ui/tooltip'
import type { FileLocation } from '@cowoo/shared'
import { createElement, type ComponentProps, type MouseEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FileOverflowMenu,
  FileOverflowMenuItems,
  hasVisibleFileShellActions
} from './FileOverflowMenu'
import type { BrowserWorkspace } from './use-workspace-file-request'

interface CapturedButton {
  readonly onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  readonly disabled?: boolean
}

const capturedButtons = vi.hoisted(() => {
  const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() }
  vi.stubGlobal('localStorage', storage)
  return [] as CapturedButton[]
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key
  })
}))

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/button')>()
  return {
    ...actual,
    Button: (props: ComponentProps<typeof actual.Button>) => {
      capturedButtons.push({ onClick: props.onClick, disabled: props.disabled })
      return actual.Button(props)
    }
  }
})

const workspace: BrowserWorkspace = {
  projectId: 'proj-1',
  threadId: 'thread-1'
}

const originalWindow = globalThis.window

function setDesktopWindow(desktop?: Partial<NonNullable<Window['cowooDesktop']>>) {
  vi.stubGlobal('window', {
    cowooDesktop: desktop
  })
}

function renderItems(
  overrides: Partial<ComponentProps<typeof FileOverflowMenuItems>> & {
    readonly file: FileLocation
  }
) {
  capturedButtons.length = 0
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(FileOverflowMenuItems, {
        workspace,
        address: overrides.file.workspacePath ?? overrides.file.path,
        navLabel: overrides.file.workspacePath ?? overrides.file.path,
        copied: 'idle',
        onCopyPath: () => {},
        onActionSuccess: () => {},
        ...overrides
      })
    )
  )
}

function extractButtons(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*>.*?<\/button>/g)].map((match) => match[0])
}

beforeEach(() => {
  capturedButtons.length = 0
})

afterEach(() => {
  vi.stubGlobal('window', originalWindow)
})

describe('FileOverflowMenu', () => {
  it('renders vertical icon + label rows for image files without an icon-only toolbar row', () => {
    setDesktopWindow({
      platform: 'darwin',
      openInFileManager: vi.fn(),
      openHtmlInBrowser: vi.fn(),
      openFileInDefaultApp: vi.fn()
    })

    const html = renderItems({
      file: { path: '/repo/photo.png', workspacePath: 'photo.png', localPath: '/repo/photo.png' }
    })
    const buttons = extractButtons(html)

    expect(html).not.toContain('flex items-center gap-1 px-1')
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toContain('w-full justify-start gap-2 px-2 text-xs')
    expect(buttons[0]).toContain('Reveal in Finder')
    expect(buttons[0]).toContain('<svg')
    expect(buttons[1]).toContain('w-full justify-start gap-2 px-2 text-xs')
    expect(buttons[1]).toContain('files.copyPath')
    expect(html).not.toContain('Open in browser')
    expect(html).not.toContain('Open with default app')
  })

  it('renders browser, file manager, and copy rows for local HTML files including dirty state', () => {
    setDesktopWindow({
      platform: 'darwin',
      openInFileManager: vi.fn(),
      openHtmlInBrowser: vi.fn(),
      openFileInDefaultApp: vi.fn()
    })

    const cleanHtml = renderItems({
      file: { path: '/repo/demo.html', workspacePath: 'demo.html', localPath: '/repo/demo.html' }
    })
    const cleanButtons = extractButtons(cleanHtml)
    expect(cleanButtons).toHaveLength(3)
    expect(cleanButtons[0]).toContain('Open in browser')
    expect(cleanButtons[0]).not.toContain('bg-status-attention')
    expect(cleanButtons[1]).toContain('Reveal in Finder')
    expect(cleanButtons[2]).toContain('files.copyPath')

    const dirtyHtml = renderItems({
      file: { path: '/repo/demo.html', workspacePath: 'demo.html', localPath: '/repo/demo.html' },
      dirty: true
    })
    const dirtyButtons = extractButtons(dirtyHtml)
    expect(dirtyButtons).toHaveLength(3)
    expect(dirtyButtons[0]).toContain('Open in browser (opens saved version)')
    expect(dirtyButtons[0]).toContain('bg-status-attention')
  })

  it('renders default-app, file manager, and copy rows for PDF files and respects attachment hideCopyPath', () => {
    setDesktopWindow({
      platform: 'win32',
      openInFileManager: vi.fn(),
      openHtmlInBrowser: vi.fn(),
      openFileInDefaultApp: vi.fn()
    })

    const pdfHtml = renderItems({
      file: { path: '/repo/spec.pdf', workspacePath: 'spec.pdf', localPath: '/repo/spec.pdf' }
    })
    const pdfButtons = extractButtons(pdfHtml)
    expect(pdfButtons).toHaveLength(3)
    expect(pdfButtons[0]).toContain('Open with default app')
    expect(pdfButtons[1]).toContain('Show in File Explorer')
    expect(pdfButtons[2]).toContain('files.copyPath')

    const attachmentHtml = renderItems({
      file: { path: 'spec.pdf', workspacePath: null },
      displayName: 'spec.pdf',
      attachmentId: 'att-1',
      hideCopyPath: true
    })
    const attachmentButtons = extractButtons(attachmentHtml)
    expect(attachmentButtons).toHaveLength(2)
    expect(attachmentButtons[0]).toContain('Open with default app')
    expect(attachmentButtons[1]).toContain('Show in File Explorer')
  })

  it('omits empty containers in Web Mode and hides the overflow trigger when no actions remain', () => {
    setDesktopWindow(undefined)
    const imageFile: FileLocation = { path: '/repo/photo.png', workspacePath: 'photo.png' }
    const pdfAttachment: FileLocation = { path: 'spec.pdf', workspacePath: null }

    expect(hasVisibleFileShellActions({ file: imageFile, workspace })).toBe(false)
    expect(
      hasVisibleFileShellActions({
        file: pdfAttachment,
        workspace,
        displayName: 'spec.pdf',
        attachmentId: 'att-1'
      })
    ).toBe(false)

    const itemsHtml = renderItems({ file: imageFile })
    expect(itemsHtml.startsWith('<button')).toBe(true)
    expect(itemsHtml).not.toContain('<div')
    expect(extractButtons(itemsHtml)).toHaveLength(1)

    const emptyTriggerHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(FileOverflowMenu, {
          file: pdfAttachment,
          workspace,
          address: 'spec.pdf',
          navLabel: 'spec.pdf',
          displayName: 'spec.pdf',
          attachmentId: 'att-1',
          hideCopyPath: true
        })
      )
    )
    expect(emptyTriggerHtml).toBe('')
  })

  it('preserves full-width disabled rows with tooltip triggers when the file is missing', () => {
    setDesktopWindow({
      platform: 'linux',
      openInFileManager: vi.fn(),
      openHtmlInBrowser: vi.fn(),
      openFileInDefaultApp: vi.fn()
    })

    const html = renderItems({
      file: {
        path: '/repo/index.html',
        workspacePath: 'index.html',
        localPath: '/repo/index.html'
      },
      missing: true
    })
    const buttons = extractButtons(html)

    expect(buttons).toHaveLength(3)
    expect(buttons[0]).toContain('disabled=""')
    expect(buttons[0]).toContain('Open in browser')
    expect(buttons[0]).toContain('w-full justify-start gap-2 px-2 text-xs')
    expect(buttons[1]).toContain('disabled=""')
    expect(buttons[1]).toContain('Show in File Manager')
    expect(html).toContain('class="flex w-full cursor-not-allowed"')
  })

  it('calls onActionSuccess to close the popover only when shell actions succeed', async () => {
    const openHtmlInBrowser = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, code: 'open_failed' })
    const openFileInDefaultApp = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, code: 'open_failed' })
    const openInFileManager = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, code: 'open_failed' })

    setDesktopWindow({
      platform: 'darwin',
      openHtmlInBrowser,
      openFileInDefaultApp,
      openInFileManager
    })

    const onHtmlSuccess = vi.fn()
    renderItems({
      file: { path: '/repo/demo.html', workspacePath: 'demo.html', localPath: '/repo/demo.html' },
      onActionSuccess: onHtmlSuccess
    })
    capturedButtons[0]?.onClick?.({} as MouseEvent<HTMLButtonElement>)
    await vi.waitFor(() => expect(onHtmlSuccess).toHaveBeenCalledTimes(1))
    capturedButtons[0]?.onClick?.({} as MouseEvent<HTMLButtonElement>)
    await vi.waitFor(() => expect(openHtmlInBrowser).toHaveBeenCalledTimes(2))
    expect(onHtmlSuccess).toHaveBeenCalledTimes(1)

    const onPdfSuccess = vi.fn()
    renderItems({
      file: { path: '/repo/spec.pdf', workspacePath: 'spec.pdf', localPath: '/repo/spec.pdf' },
      onActionSuccess: onPdfSuccess
    })
    capturedButtons[0]?.onClick?.({} as MouseEvent<HTMLButtonElement>)
    await vi.waitFor(() => expect(onPdfSuccess).toHaveBeenCalledTimes(1))
    capturedButtons[0]?.onClick?.({} as MouseEvent<HTMLButtonElement>)
    await vi.waitFor(() => expect(openFileInDefaultApp).toHaveBeenCalledTimes(2))
    expect(onPdfSuccess).toHaveBeenCalledTimes(1)

    capturedButtons[1]?.onClick?.({} as MouseEvent<HTMLButtonElement>)
    await vi.waitFor(() => expect(onPdfSuccess).toHaveBeenCalledTimes(2))
    capturedButtons[1]?.onClick?.({} as MouseEvent<HTMLButtonElement>)
    await vi.waitFor(() => expect(openInFileManager).toHaveBeenCalledTimes(2))
    expect(onPdfSuccess).toHaveBeenCalledTimes(2)
  })
})
