import {
  ALLOWED_IMAGE_MIME_TYPES,
  type DaemonRuntimeInfo,
  type MessageImageAttachment
} from '@cowoo/shared'
import { useCallback, useEffect } from 'react'
import { create } from 'zustand'
import {
  readStoredDraftImages,
  writeStoredDraftImages,
  type StoredDraftImage
} from '@/state/composer-draft-images'

const MAX_IMAGES_PER_MESSAGE = 8
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const ALLOWED_SET = new Set<string>(ALLOWED_IMAGE_MIME_TYPES)
const EMPTY_IMAGES: readonly PendingComposerImage[] = []

export interface PendingComposerImage {
  readonly localId: string
  readonly file: Blob
  readonly previewUrl: string
  readonly name: string
  readonly mimeType: string
  readonly size: number
}

const useDraftImagesStore = create<Record<string, PendingComposerImage[]>>(() => ({}))
const hydratedKeys = new Set<string>()
const dirtyKeys = new Set<string>()

function toStoredItems(items: readonly PendingComposerImage[]): StoredDraftImage[] {
  return items.map(({ localId, name, mimeType, size, file }) => ({
    localId,
    name,
    mimeType,
    size,
    file
  }))
}

function normalizeMime(file: File): string | null {
  const raw = file.type.trim().toLowerCase()
  const normalized = raw === 'image/jpg' ? 'image/jpeg' : raw
  return ALLOWED_SET.has(normalized) ? normalized : null
}

export function extractImageFilesFromClipboard(data: DataTransfer | null): File[] {
  if (!data) return []
  const files: File[] = []
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  if (files.length > 0) return files
  return Array.from(data.files ?? []).filter((file) => file.type.startsWith('image/'))
}

export function appendComposerImageFiles(
  draftKey: string,
  incoming: readonly File[],
  onError?: (message: string) => void
): void {
  if (incoming.length === 0) return
  const current = useDraftImagesStore.getState()[draftKey] ?? []
  const accepted: PendingComposerImage[] = []
  const remaining = Math.max(0, MAX_IMAGES_PER_MESSAGE - current.length)

  for (const file of incoming) {
    if (accepted.length >= remaining) {
      onError?.(`You can attach up to ${MAX_IMAGES_PER_MESSAGE} images per message.`)
      break
    }
    const mimeType = normalizeMime(file)
    if (!mimeType) {
      onError?.('Only PNG, JPEG, WebP, and GIF images are supported.')
      continue
    }
    if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
      onError?.('Images must be smaller than 8 MB.')
      continue
    }
    accepted.push({
      localId: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
      name: file.name || `pasted-image.${mimeType.split('/')[1] ?? 'png'}`,
      mimeType,
      size: file.size
    })
  }

  if (accepted.length > 0) {
    onError?.('')
    dirtyKeys.add(draftKey)
    const next = [...(useDraftImagesStore.getState()[draftKey] ?? []), ...accepted]
    useDraftImagesStore.setState({ [draftKey]: next })
    void writeStoredDraftImages(draftKey, toStoredItems(next))
  }
}

export function useComposerImages(draftKey: string, onError: (message: string) => void) {
  const images = useDraftImagesStore((state) => state[draftKey] ?? EMPTY_IMAGES)

  useEffect(() => {
    if (hydratedKeys.has(draftKey)) return
    hydratedKeys.add(draftKey)
    let cancelled = false

    void readStoredDraftImages(draftKey).then((stored) => {
      if (cancelled || dirtyKeys.has(draftKey) || stored.length === 0) return
      const restored: PendingComposerImage[] = stored.map((item) => ({
        ...item,
        previewUrl: URL.createObjectURL(item.file)
      }))
      useDraftImagesStore.setState({ [draftKey]: restored })
    })

    return () => {
      cancelled = true
    }
  }, [draftKey])

  const addFiles = useCallback(
    (incoming: readonly File[]) => {
      appendComposerImageFiles(draftKey, incoming, onError)
    },
    [draftKey, onError]
  )

  const removeImage = useCallback(
    (localId: string) => {
      dirtyKeys.add(draftKey)
      const prev = useDraftImagesStore.getState()[draftKey] ?? []
      const target = prev.find((item) => item.localId === localId)
      if (target) URL.revokeObjectURL(target.previewUrl)
      const next = prev.filter((item) => item.localId !== localId)
      useDraftImagesStore.setState({ [draftKey]: next })
      void writeStoredDraftImages(draftKey, toStoredItems(next))
    },
    [draftKey]
  )

  const clearImages = useCallback(
    (sentImages: readonly PendingComposerImage[]) => {
      if (sentImages.length === 0) return
      const sentIds = new Set(sentImages.map((item) => item.localId))
      dirtyKeys.add(draftKey)
      const prev = useDraftImagesStore.getState()[draftKey] ?? []
      for (const item of prev) {
        if (sentIds.has(item.localId)) URL.revokeObjectURL(item.previewUrl)
      }
      const next = prev.filter((item) => !sentIds.has(item.localId))
      useDraftImagesStore.setState({ [draftKey]: next })
      void writeStoredDraftImages(draftKey, toStoredItems(next))
    },
    [draftKey]
  )

  const uploadAll = useCallback(
    async (
      daemon: DaemonRuntimeInfo,
      threadId: string,
      pending: readonly PendingComposerImage[]
    ): Promise<MessageImageAttachment[]> => {
      if (pending.length === 0) return []
      return Promise.all(
        pending.map(async (item) => {
          const params = new URLSearchParams({ name: item.name })
          const response = await fetch(
            `http://${daemon.host}:${daemon.port}/api/threads/${threadId}/attachments?${params}`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${daemon.token}`,
                'Content-Type': item.mimeType
              },
              body: item.file
            }
          )
          if (!response.ok) {
            const payload = (await response.json().catch(() => null)) as { error?: string } | null
            throw new Error(payload?.error || `Image upload failed (${response.status})`)
          }
          const payload = (await response.json()) as { attachment: MessageImageAttachment }
          return payload.attachment
        })
      )
    },
    []
  )

  const containerHandlers = {
    onPasteCapture(event: React.ClipboardEvent<HTMLDivElement>) {
      const pasted = extractImageFilesFromClipboard(event.clipboardData)
      if (pasted.length > 0) {
        event.preventDefault()
        addFiles(pasted)
      }
    },
    onDragOver(event: React.DragEvent<HTMLDivElement>) {
      if (Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault()
    },
    onDrop(event: React.DragEvent<HTMLDivElement>) {
      const dropped = extractImageFilesFromClipboard(event.dataTransfer)
      if (dropped.length > 0) {
        event.preventDefault()
        addFiles(dropped)
      }
    }
  }

  return { images, addFiles, removeImage, clearImages, uploadAll, containerHandlers }
}
