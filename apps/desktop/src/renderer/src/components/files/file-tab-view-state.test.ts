import { afterEach, describe, expect, it } from 'vitest'
import {
  clearAllFileTabViewStates,
  deleteFileTabViewState,
  getFileTabViewState,
  getPdfTabPassword,
  setFileTabViewState,
  setPdfTabPassword
} from './file-tab-view-state'

afterEach(() => {
  clearAllFileTabViewStates()
})

describe('file-tab-view-state', () => {
  it('retains PDF view state and transient password across remounts and clears on tab close', () => {
    const tabId = '["file","p1","t1","report.pdf"]'
    setFileTabViewState(tabId, {
      path: 'report.pdf',
      preview: true,
      lineRequest: undefined,
      pdf: {
        page: 7,
        scrollOffsetRatio: 0.35,
        zoomMode: 'custom',
        scale: 1.25,
        rotation: 90,
        sidebarMode: 'thumbnails'
      }
    })
    setPdfTabPassword(tabId, 'secret-123')

    expect(getFileTabViewState(tabId)?.pdf).toEqual({
      page: 7,
      scrollOffsetRatio: 0.35,
      zoomMode: 'custom',
      scale: 1.25,
      rotation: 90,
      sidebarMode: 'thumbnails'
    })
    expect(getPdfTabPassword(tabId)).toBe('secret-123')

    deleteFileTabViewState(tabId)
    expect(getFileTabViewState(tabId)).toBeUndefined()
    expect(getPdfTabPassword(tabId)).toBeUndefined()
  })
})
