import {
  AgentSkillSlugSchema,
  type AgentSkillDocument,
  type PromoteAgentSkillInput,
  type UpsertAgentSkillInput
} from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { AgentSkillEditorToolbar } from './AgentSkillEditorToolbar'

export interface SkillDraftPayload extends UpsertAgentSkillInput {
  readonly slug: string
}

interface AgentSkillEditorProps {
  readonly mode: 'create' | 'edit'
  readonly skill: AgentSkillDocument | null
  readonly saving: boolean
  readonly deleting: boolean
  readonly promoting: boolean
  readonly error: string | null
  readonly notice: string | null
  readonly onSave: (payload: SkillDraftPayload) => Promise<void>
  readonly onDelete: (slug: string) => Promise<void>
  readonly onPromote: (slug: string, input: PromoteAgentSkillInput) => Promise<void>
  readonly onCancelCreate: () => void
}

function splitCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

export function AgentSkillEditor({
  mode,
  skill,
  saving,
  deleting,
  promoting,
  error,
  notice,
  onSave,
  onDelete,
  onPromote,
  onCancelCreate
}: AgentSkillEditorProps) {
  const { t } = useTranslation()
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [keywordsText, setKeywordsText] = useState('')
  const [pathsText, setPathsText] = useState('')
  const [content, setContent] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  useEffect(() => {
    setValidationError(null)
    if (mode === 'create') {
      setSlug('')
      setName('')
      setDescription('')
      setKeywordsText('')
      setPathsText('')
      setContent('---\nname: \ndescription: \n---\n\n# Steps\n\n1. ')
      return
    }
    if (skill) {
      setSlug(skill.slug)
      setName(skill.name)
      setDescription(skill.description)
      setKeywordsText((skill.triggers?.keywords ?? []).join(', '))
      setPathsText((skill.triggers?.paths ?? []).join(', '))
      setContent(skill.content)
    }
  }, [mode, skill])

  const handleSubmit = () => {
    const cleanSlug = slug.trim()
    if (mode === 'create') {
      const parsed = AgentSkillSlugSchema.safeParse(cleanSlug)
      if (!parsed.success) {
        setValidationError(
          parsed.error.issues[0]?.message ?? t('growth.skillSlugInvalid', 'Invalid skill slug')
        )
        return
      }
    }
    if (!content.trim()) {
      setValidationError(t('growth.skillContentRequired', 'Skill Markdown content is required.'))
      return
    }
    setValidationError(null)
    const keywords = splitCommaList(keywordsText)
    const paths = splitCommaList(pathsText)
    const triggers =
      keywords.length > 0 || paths.length > 0
        ? {
            ...(keywords.length > 0 ? { keywords } : {}),
            ...(paths.length > 0 ? { paths } : {})
          }
        : undefined
    void onSave({
      slug: cleanSlug,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(triggers ? { triggers } : {}),
      content
    })
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <AgentSkillEditorToolbar
        mode={mode}
        slug={slug}
        skill={skill}
        saving={saving}
        deleting={deleting}
        promoting={promoting}
        onSave={handleSubmit}
        onDelete={onDelete}
        onPromote={onPromote}
        onCancelCreate={onCancelCreate}
      />

      <div className="grid gap-2.5 sm:grid-cols-2">
        {mode === 'create' && (
          <FormField label={t('growth.skillSlugLabel', 'Slug')}>
            <Input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="order-smoke-test"
              className="font-mono text-xs"
            />
          </FormField>
        )}
        <FormField label={t('growth.skillNameLabel', 'Name')}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('growth.skillNamePlaceholder', 'Order Smoke Test')}
          />
        </FormField>
        <FormField
          label={t('growth.skillDescriptionLabel', 'Description')}
          className={mode === 'edit' ? 'sm:col-span-1' : 'sm:col-span-2'}
        >
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t(
              'growth.skillDescriptionPlaceholder',
              'Short 1-line summary for system index'
            )}
          />
        </FormField>
        <FormField label={t('growth.skillKeywordsLabel', 'Keyword triggers')}>
          <Input
            value={keywordsText}
            onChange={(event) => setKeywordsText(event.target.value)}
            placeholder="checkout, smoke test"
          />
        </FormField>
        <FormField label={t('growth.skillPathsLabel', 'Path triggers')}>
          <Input
            value={pathsText}
            onChange={(event) => setPathsText(event.target.value)}
            placeholder="src/checkout/**, tests/**"
            className="font-mono text-xs"
          />
        </FormField>
      </div>

      <textarea
        aria-label="SKILL.md"
        value={content}
        onChange={(event) => setContent(event.target.value)}
        className="min-h-48 flex-1 resize-none rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
      />

      {(validationError || error) && (
        <p role="alert" className="text-xs text-destructive">
          {validationError ?? error}
        </p>
      )}
      {notice && !error && !validationError && (
        <p role="status" className="text-xs text-status-ready">
          {notice}
        </p>
      )}
    </div>
  )
}
