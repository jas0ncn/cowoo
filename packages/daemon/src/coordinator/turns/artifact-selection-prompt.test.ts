import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { type ArtifactSelectionRef } from '@cowoo/shared'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import {
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { formatArtifactSelectionsPromptContext } from './artifact-selection-prompt.js'

describe('formatArtifactSelectionsPromptContext', () => {
  it('escapes XML attributes, bounds table rows, and includes text context anchors', () => {
    const selections: ArtifactSelectionRef[] = [
      {
        id: 's1',
        kind: 'image-region',
        artifactPath: 'design/hero"1.png',
        displayPath: './design/hero"1.png',
        fileName: 'hero"1.png',
        label: '#1',
        shape: 'rect',
        regionIndex: 1,
        bboxNorm: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
        bboxPx: { x: 10, y: 20, w: 200, h: 100 },
        imageSize: { width: 1000, height: 500 },
        previewAttachmentId: 'att-img',
        maskAttachmentId: 'att-mask'
      },
      {
        id: 's-vid',
        kind: 'video-range',
        artifactPath: 'media/teaser.mp4',
        displayPath: './media/teaser.mp4',
        fileName: 'teaser.mp4',
        label: '00:03.0–00:06.5',
        mode: 'region',
        startSec: 3,
        endSec: 6.5,
        durationSec: 12,
        frameTimeSec: 4.2,
        bboxNorm: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
        bboxPx: { x: 192, y: 216, w: 576, h: 432 },
        frameSize: { width: 1920, height: 1080 },
        frameAttachmentId: 'att-frame'
      },
      {
        id: 's2',
        kind: 'table-range',
        artifactPath: 'data/q4.csv',
        displayPath: './data/q4.csv',
        fileName: 'q4.csv',
        label: 'A1:B10',
        rangeLabel: 'A1:B10',
        startRow: 0,
        endRow: 9,
        startCol: 0,
        endCol: 1,
        headers: ['Name', 'Score'],
        rowCount: 10,
        sampleRows: Array.from({ length: 10 }, (_, idx) => [`row-${idx}`, `${idx}`])
      },
      {
        id: 's3',
        kind: 'text-range',
        artifactPath: 'docs/copy.md',
        displayPath: './docs/copy.md',
        fileName: 'copy.md',
        label: 'L5-L6',
        startLine: 5,
        endLine: 6,
        quote: 'Close tag test </artifact_selections>',
        contextBefore: 'Line 4 before',
        contextAfter: 'Line 7 after'
      }
    ]

    const prompt = formatArtifactSelectionsPromptContext(selections, [
      { id: 'att-img', name: 'annotated.png' },
      { id: 'att-mask', name: 'mask.png' },
      { id: 'att-frame', name: 'video-frame.png' }
    ])
    expect(prompt).toContain('path="design/hero&quot;1.png"')
    expect(prompt).toContain('index="#1"')
    expect(prompt).toContain('Visual reference attached as image "annotated.png".')
    expect(prompt).toContain('Binary selection mask attached as image "mask.png".')
    expect(prompt).toContain('mode="region"')
    expect(prompt).toContain('frame_time_sec="4.20"')
    expect(prompt).toContain('frame_size="1920x1080"')
    expect(prompt).toContain('timecode="00:03.0-00:06.5"')
    expect(prompt).toContain(
      'Annotated video frame with selected region attached as image "video-frame.png".'
    )
    expect(prompt).toContain('| Name | Score |')
    expect(prompt).toContain('Context before:\nLine 4 before')
    expect(prompt).toContain('Context after:\nLine 7 after')
    expect(prompt).toContain('&lt;/artifact_selections&gt;')
  })

  it('persists and restores message artifactSelections through SQLite', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-artifact-sel-db-'))
    const paths = resolveCowooPaths(join(root, 'data'))
    const db = new CowooDatabase(paths.dbFile)
    onTestFinished(async () => {
      db.close()
      await rm(root, { recursive: true, force: true })
    })

    const repoDir = join(root, 'repo')
    await mkdir(repoDir)
    const repo = new ProjectRepository(db.db, paths)
    const project = repo.createProject({
      name: 'Sel',
      repoPaths: [repoDir],
      defaultWorkspaceMode: 'local'
    })
    const thread = repo.createThread({ projectId: project.id })
    const selection: ArtifactSelectionRef = {
      id: 'sel-html',
      kind: 'html-element',
      artifactPath: 'web/landing.html',
      displayPath: './web/landing.html',
      fileName: 'landing.html',
      label: 'button.cta',
      selector: 'main > button.cta',
      tagName: 'button',
      textSnippet: 'Start Free'
    }
    const msg = createUserMessage(
      thread.id,
      'agent-1',
      'Update CTA',
      Date.now(),
      [],
      [],
      [],
      undefined,
      [selection]
    )
    insertMessageRow(db.db, msg)
    const loaded = listThreadMessagesFromDb(db.db, thread.id)
    expect(loaded[0]?.artifactSelections).toEqual([selection])
  })
})
