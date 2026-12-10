import { useTranslation } from 'react-i18next'
import { FormField } from '@/components/ui/form-field'

export function AgentRoleFields({
  formId,
  scope,
  setScope
}: {
  formId: string
  scope: string
  setScope: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <FormField label={t('agent.scopeSummary')} htmlFor={`${formId}-scope`}>
      <textarea
        rows={2}
        className="w-full resize-y rounded-md border border-input bg-muted/45 px-2.5 py-1.5 text-sm focus-visible:outline-ring"
        id={`${formId}-scope`}
        maxLength={160}
        value={scope}
        onChange={(e) => setScope(e.target.value)}
      />
    </FormField>
  )
}
