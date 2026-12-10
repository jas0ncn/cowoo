import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function ConnectorAllowlistManualRow({
  busy,
  onAdd
}: {
  readonly busy: boolean
  onAdd(entry: { id: string; idType: 'union_id' | 'open_id'; displayName?: string }): Promise<void>
}) {
  const { t } = useTranslation()
  const [entryId, setEntryId] = useState('')
  const [idType, setIdType] = useState<'union_id' | 'open_id'>('union_id')
  const [displayName, setDisplayName] = useState('')

  const handleSubmit = async () => {
    if (!entryId.trim()) return
    await onAdd({
      id: entryId.trim(),
      idType,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {})
    })
    setEntryId('')
    setDisplayName('')
  }

  return (
    <div className="grid gap-2 rounded-lg border border-border/70 bg-muted/20 p-2.5 sm:grid-cols-[120px_1fr_1fr_auto]">
      <Select value={idType} onValueChange={(v) => setIdType(v as 'union_id' | 'open_id')}>
        <SelectTrigger className="h-8 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="union_id">union_id</SelectItem>
          <SelectItem value="open_id">open_id</SelectItem>
        </SelectContent>
      </Select>
      <Input
        value={entryId}
        onChange={(e) => setEntryId(e.target.value)}
        placeholder="on_..."
        className="h-8 text-xs"
      />
      <Input
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        placeholder={t('connectors.optionalName', 'Display name (optional)')}
        className="h-8 text-xs"
      />
      <Button
        type="button"
        size="xs"
        disabled={busy || !entryId.trim()}
        onClick={() => void handleSubmit()}
      >
        <Plus className="size-3" />
        {t('common.add', 'Add')}
      </Button>
    </div>
  )
}
