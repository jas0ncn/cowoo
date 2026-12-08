/** @deprecated Prefer use-composer-attachments. Thin compatibility re-exports. */
export {
  appendComposerImageFiles,
  useComposerAttachments as useComposerImages
} from './use-composer-attachments'
export type { PendingComposerAttachment as PendingComposerImage } from '@/state/composer-attachments-store'
