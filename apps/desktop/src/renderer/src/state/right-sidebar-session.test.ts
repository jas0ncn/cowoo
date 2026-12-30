import { describe, expect, it } from 'vitest'
import { restoreRightSidebar, saveRightSidebar, sidebarKey } from './right-sidebar-session'
import { toolTabId, type WorkspaceFileTab } from './workspace-tool-tabs'

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => Array.from(data.keys())[index] ?? null,
    removeItem: (key) => {
      data.delete(key)
    },
    setItem: (key, value) => {
      data.set(key, value)
    }
  }
}

describe('right-sidebar-session PDF tab persistence', () => {
  it('persists attachmentId PDF tabs and excludes ephemeral draftAttachment tabs', () => {
    const storage = createMemoryStorage()
    const scope = sidebarKey('p1', 't1')
    const attachmentTab: WorkspaceFileTab = {
      kind: 'file',
      projectId: 'p1',
      threadId: 't1',
      path: 'attachment://t1/att-1.pdf',
      workspacePath: null,
      displayName: 'Spec.pdf',
      attachmentId: 'att-1.pdf'
    }
    const draftTab: WorkspaceFileTab = {
      kind: 'file',
      projectId: 'p1',
      threadId: 't1',
      path: 'draft-pdf://p1:t1/local-1',
      workspacePath: null,
      displayName: 'Draft.pdf',
      draftAttachment: { draftKey: 'p1:t1', localId: 'local-1' }
    }

    saveRightSidebar(storage, {
      rightSidebarOpen: true,
      sessions: {
        [scope]: {
          activeToolTab: toolTabId(draftTab),
          toolTabs: [attachmentTab, draftTab]
        }
      }
    })

    const restored = restoreRightSidebar(storage)
    expect(restored.sessions[scope]?.toolTabs).toEqual([attachmentTab])
    expect(restored.sessions[scope]?.activeToolTab).toBe('home')
  })
})

it('restores discussions without transient quote focus', () => {
  const storage = createMemoryStorage()
  const tab = { kind: 'discussion', projectId: 'p', threadId: 't', discussionId: 'd' } as const
  const scope = sidebarKey('p', 't')
  saveRightSidebar(storage, {
    rightSidebarOpen: true,
    sessions: {
      [scope]: {
        activeToolTab: toolTabId(tab),
        toolTabs: [{ ...tab, focusMessageId: 'm', focusRequestSeq: 3 }]
      }
    }
  })
  expect(restoreRightSidebar(storage).sessions[scope]?.toolTabs).toEqual([tab])
})
