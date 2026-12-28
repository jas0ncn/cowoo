import {
  displayWorkspacePath,
  type ArtifactSelectionRef,
  type HtmlElementSelection
} from '@cowoo/shared'
import { useCallback, useEffect, useState, type RefObject } from 'react'
import type { HtmlPreviewBridgeMessage } from '../../html-preview-document'

export function useHtmlElementPicker({
  iframeRef,
  channelToken,
  filePath,
  initialPickMode = false,
  focusSelection,
  focusSelectionSeq
}: {
  iframeRef: RefObject<HTMLIFrameElement | null>
  channelToken: string
  filePath: string
  initialPickMode?: boolean
  focusSelection?: ArtifactSelectionRef
  focusSelectionSeq?: number
}) {
  const [pickMode, setPickMode] = useState(initialPickMode)
  const [picked, setPicked] = useState<HtmlElementSelection | null>(null)

  const postHighlight = useCallback(
    (selector: string) => {
      const win = iframeRef.current?.contentWindow
      if (!win) return
      try {
        win.postMessage(
          { type: 'cowoo-html-preview:highlight-element', token: channelToken, selector },
          '*'
        )
      } catch {
        /* iframe not ready */
      }
    },
    [channelToken, iframeRef]
  )

  useEffect(() => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    try {
      win.postMessage(
        { type: 'cowoo-html-preview:set-pick-mode', token: channelToken, enabled: pickMode },
        '*'
      )
    } catch {
      /* iframe not yet ready */
    }
  }, [channelToken, iframeRef, pickMode])

  useEffect(() => {
    if (focusSelection?.kind === 'html-element') {
      postHighlight(focusSelection.selector)
    }
  }, [focusSelection, focusSelectionSeq, postHighlight])

  function syncPickModeOnLoad() {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    if (pickMode) {
      try {
        win.postMessage(
          { type: 'cowoo-html-preview:set-pick-mode', token: channelToken, enabled: true },
          '*'
        )
      } catch {
        /* ignore */
      }
    }
    if (focusSelection?.kind === 'html-element') {
      postHighlight(focusSelection.selector)
    }
  }

  function handlePickedMessage(msg: Extract<HtmlPreviewBridgeMessage, { type: 'element-picked' }>) {
    const fileName = filePath.split(/[\\/]/).pop() ?? 'page.html'
    const shortLabel = msg.selector.split('>').at(-1)?.trim() || msg.tagName
    setPicked({
      id: crypto.randomUUID(),
      kind: 'html-element',
      artifactPath: filePath,
      displayPath: displayWorkspacePath(filePath),
      fileName,
      label: shortLabel.slice(0, 120),
      selector: msg.selector.slice(0, 512),
      tagName: msg.tagName.slice(0, 64),
      textSnippet: msg.textSnippet.slice(0, 400),
      ...(msg.bboxNorm ? { bboxNorm: msg.bboxNorm } : {})
    })
  }

  return {
    pickMode,
    setPickMode,
    picked,
    setPicked,
    syncPickModeOnLoad,
    handlePickedMessage
  }
}
