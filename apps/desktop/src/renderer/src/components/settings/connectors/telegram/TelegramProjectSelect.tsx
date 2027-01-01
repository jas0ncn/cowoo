import type { Project } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { FormField } from '@/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function TelegramProjectSelect({
  label,
  projects,
  value,
  disabled,
  onChange
}: {
  readonly label: string
  readonly projects: readonly Project[]
  readonly value: string
  readonly disabled: boolean
  onChange(projectId: string): void
}) {
  const { t } = useTranslation()
  return (
    <FormField label={label}>
      <Select value={value} disabled={disabled || !projects.length} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder={t('telegram.pickProject', 'Choose a project')} />
        </SelectTrigger>
        <SelectContent>
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  )
}
