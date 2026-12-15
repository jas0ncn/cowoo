import { Textarea } from '@/components/ui/input'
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
      <Textarea
        rows={2}
        className="text-sm"
        id={`${formId}-scope`}
        maxLength={160}
        value={scope}
        onChange={(e) => setScope(e.target.value)}
      />
    </FormField>
  )
}
