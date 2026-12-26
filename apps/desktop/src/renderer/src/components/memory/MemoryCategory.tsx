import { useTranslation } from 'react-i18next'
import { Select, SelectTrigger, SelectValue, SelectItem, SelectContent } from '../ui/select'
export function MemoryCategory({
  tab,
  changeTab
}: {
  tab: string
  changeTab: (value: string) => void
}) {
  const { t } = useTranslation()
  return (
    <Select value={tab} onValueChange={changeTab}>
      <SelectTrigger
        className="min-w-0 max-w-full shrink gap-1.5 bg-transparent px-1 text-sm font-semibold [&>span]:truncate"
        aria-label={t('recall.manage')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {['profile', 'private', 'shared', 'review', 'archived'].map((k) => (
          <SelectItem key={k} value={k}>
            {t('recall.' + (k === 'profile' ? 'profileTitle' : k))}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
