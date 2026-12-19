import { Check, Clock3, Pause, Pencil, Play, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WooPlanVerb } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { usePlanLabels } from './plan-labels'
export function PlanActions({
  paused,
  pending,
  run,
  at,
  setEditing
}: {
  paused: boolean
  pending: boolean
  run: (verb: WooPlanVerb) => Promise<void>
  at: number | null
  setEditing: (edit: boolean) => void
}) {
  const { t } = useTranslation()
  const labels = usePlanLabels()
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-border pt-2">
      {confirm ? (
        <>
          <Button
            size="xs"
            variant="destructive"
            disabled={pending}
            onClick={() => {
              setConfirm(false)
              void run('cancel')
            }}
          >
            {t('wooPlan.stop', 'Cancel item')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>
            {t('wooPlan.keep', 'Keep')}
          </Button>
        </>
      ) : (
        <>
          {!paused && at !== null && at < Date.now() + 3600000 && (
            <Button
              size="xs"
              variant="secondary"
              disabled={pending}
              onClick={() => void run('snooze')}
            >
              <Clock3 className="size-3" />
              {labels.snooze}
            </Button>
          )}
          {(
            [
              ['edit', Pencil, t('wooPlan.edit', 'Edit')],
              [
                paused ? 'resume' : 'pause',
                paused ? Play : Pause,
                paused ? labels.resume : t('wooPlan.pause', 'Pause')
              ],
              ['complete', Check, t('wooPlan.complete', 'Complete')],
              ['cancel', X, t('wooPlan.stop', 'Cancel item')]
            ] as const
          ).map(([verb, Symbol, label]) => (
            <Button
              key={verb}
              size="icon-sm"
              variant="ghost"
              disabled={pending}
              title={label}
              aria-label={label}
              onClick={() =>
                verb === 'edit'
                  ? setEditing(true)
                  : verb === 'cancel'
                    ? setConfirm(true)
                    : void run(verb)
              }
            >
              <Symbol className="size-3.5" />
            </Button>
          ))}
        </>
      )}
    </div>
  )
}
