import { initialPlanSchedule } from './plan-schedule'
import { useState } from 'react'
import type { WooPlan } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { planAction, postPlan, refreshWooPlans } from './plan-client'

function localValue(at: number) {
  const date = new Date(at)
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export function PlanEditor({
  item,
  initialKind,
  close
}: {
  item?: WooPlan
  initialKind?: WooPlan['kind']
  close: () => void
}) {
  const { t } = useTranslation()
  const [original] = useState(item)
  const [kind, setKind] = useState<string>(item?.kind ?? initialKind ?? 'reminder')
  const [title, setTitle] = useState(item?.title ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [schedule] = useState(() => initialPlanSchedule(initialKind, new Date()))
  const [repeat, setRepeat] = useState<string>(item ? (item.recurrence ?? 'once') : schedule.repeat)
  const [operationKey] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState(() =>
    localValue((item?.kind === 'follow_up' ? item.nextCheckAt : item?.dueAt) ?? schedule.at)
  )
  function changeKind(next: string) {
    setKind(next)
    setRepeat(next === 'briefing' ? 'weekly' : 'once')
  }
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const labels: Record<string, string> = {
    reminder: t('wooPlan.reminder', 'Reminder'),
    follow_up: t('wooPlan.follow', 'Follow-up'),
    briefing: t('wooPlan.briefing', 'Briefing'),
    once: t('wooPlan.once', 'Once'),
    daily: t('wooPlan.daily', 'Daily'),
    weekdays: t('wooPlan.weekdays', 'Weekdays'),
    weekly: t('wooPlan.weekly', 'Weekly'),
    monthly: t('wooPlan.monthly', 'Monthly')
  }
  function picker(value: string, set: (value: string) => void, options: string[]) {
    return (
      <Select value={value} onValueChange={set}>
        <SelectTrigger aria-label={labels[value]} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((key) => (
            <SelectItem key={key} value={key}>
              {labels[key]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  async function save() {
    setSaving(true)
    const at = new Date(date).getTime()
    const changedTime =
      !original ||
      date !== localValue((kind === 'follow_up' ? original.nextCheckAt : original.dueAt) ?? 0)
    const changes = {
      title,
      description,
      ...(kind === 'follow_up'
        ? { nextCheckAt: at }
        : {
            ...(changedTime
              ? { dueAt: at, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
              : {}),
            recurrence: repeat === 'once' ? null : repeat
          })
    }
    try {
      if (original) await planAction(original, 'update', { changes })
      else await postPlan(kind.replace('_', '-') + '/create', { ...changes, operationKey })
      close()
    } catch {
      setFailed(true)
      setSaving(false)
    }
    void refreshWooPlans()
  }
  return (
    <form
      className="min-w-0 space-y-3 text-xs"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {!original && picker(kind, changeKind, ['reminder', 'follow_up', 'briefing'])}
      <Input
        autoFocus
        required
        value={title}
        maxLength={160}
        placeholder={t('wooPlan.title', 'Title')}
        aria-label={t('wooPlan.title', 'Title')}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Textarea
        rows={2}
        value={description}
        maxLength={2000}
        placeholder={t('wooPlan.details', 'Details or briefing focus')}
        aria-label={t('wooPlan.details', 'Details or briefing focus')}
        onChange={(e) => setDescription(e.target.value)}
      />
      <label className="block text-muted-foreground">
        {kind === 'follow_up' ? t('wooPlan.check', 'Next review') : t('wooPlan.time', 'Local time')}
        <Input
          className="mt-1 min-w-0 text-foreground"
          type="datetime-local"
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      {kind !== 'follow_up' &&
        picker(repeat, setRepeat, ['once', 'daily', 'weekdays', 'weekly', 'monthly'])}
      {failed && (
        <p role="alert" className="text-destructive">
          {t('wooPlan.error', 'Could not update. Check the latest details and retry.')}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={close}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={saving || !title.trim() || !date}>
          {t('common.save', 'Save')}
        </Button>
      </div>
    </form>
  )
}
