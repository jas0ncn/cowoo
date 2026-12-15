import { CreateCustomEngineSchema } from '@cowoo/shared'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Input, Textarea } from '@/components/ui/input'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'

import { parseEnvLines } from './engine-cli-metadata'

export function AddCustomEngineButton() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const create = useEngineSettingsStore((s) => s.createCustomEngine)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const label = t('settings.addCustomEngine')
  return (
    <>
      <Button
        size="sm"
        disabled={!daemon}
        onClick={() => {
          setError('')
          setOpen(true)
        }}
      >
        <Plus />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={async (event) => {
              event.preventDefault()
              if (!daemon || saving) return
              const fields = Object.fromEntries(new FormData(event.currentTarget))
              const input = CreateCustomEngineSchema.safeParse({
                ...fields,
                env: parseEnvLines(String(fields.env ?? ''))
              })
              if (!input.success) {
                setError(t('settings.customEngineFieldsHint'))
                return
              }
              setSaving(true)
              setError('')
              try {
                await create(daemon, input.data)
                setOpen(false)
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setSaving(false)
              }
            }}
          >
            <FormField label={t('agent.nameLabel')} htmlFor="custom-engine-name">
              <Input id="custom-engine-name" name="name" maxLength={64} required autoFocus />
            </FormField>
            <FormField label={t('settings.customEngineCommand')} htmlFor="custom-engine-command">
              <Input
                id="custom-engine-command"
                name="executableOverride"
                placeholder="my-acp-agent"
                required
              />
            </FormField>
            <FormField label={t('settings.cliExtraArgs')} htmlFor="custom-engine-args">
              <Input
                id="custom-engine-args"
                name="extraArgs"
                placeholder={'--profile "local agent"'}
              />
            </FormField>
            <FormField label={t('settings.cliEnvVars')} htmlFor="custom-engine-env">
              <Textarea
                id="custom-engine-env"
                name="env"
                rows={2}
                placeholder="HTTP_PROXY=http://127.0.0.1:7890"
                className="font-mono text-xs"
              />
            </FormField>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setOpen(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {t('common.save')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
