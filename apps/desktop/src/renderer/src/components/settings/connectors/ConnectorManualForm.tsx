import type { ConnectorRegion } from '@cowoo/shared'
import { Lock } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

interface ConnectorManualFormProps {
  readonly busy?: boolean
  readonly error?: string | null
  readonly localOnlyHint?: boolean
  onSubmit(input: { appId: string; appSecret: string; domain: ConnectorRegion }): Promise<void>
}

export function ConnectorManualForm({
  busy = false,
  error = null,
  localOnlyHint = false,
  onSubmit
}: ConnectorManualFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [appId, setAppId] = useState('')
  const [appSecret, setAppSecret] = useState('')
  const [domain, setDomain] = useState<ConnectorRegion>('feishu')

  const valid = appId.trim().length > 0 && appSecret.trim().length > 0

  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t('connectors.appIdLabel', 'App ID')} htmlFor={`${id}-app-id`}>
          <Input
            id={`${id}-app-id`}
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
            placeholder="cli_a9c4..."
            autoComplete="off"
            disabled={busy}
          />
        </FormField>
        <FormField label={t('connectors.appSecretLabel', 'App Secret')} htmlFor={`${id}-secret`}>
          <Input
            id={`${id}-secret`}
            type="password"
            value={appSecret}
            onChange={(e) => setAppSecret(e.target.value)}
            placeholder="••••••••••••"
            autoComplete="new-password"
            disabled={busy}
          />
        </FormField>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Select
            value={domain}
            onValueChange={(v) => setDomain(v as ConnectorRegion)}
            disabled={busy}
          >
            <SelectTrigger className="h-7 w-36 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="feishu">{t('connectors.regionFeishu', 'Feishu CN')}</SelectItem>
              <SelectItem value="lark">{t('connectors.regionLark', 'Lark Global')}</SelectItem>
            </SelectContent>
          </Select>
          {localOnlyHint && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Lock className="size-3" />
              {t('connectors.directToDaemonStore', 'Direct to Daemon store')}
            </span>
          )}
        </div>

        <Button
          type="button"
          size="xs"
          disabled={busy || !valid}
          onClick={() =>
            void onSubmit({ appId: appId.trim(), appSecret: appSecret.trim(), domain })
          }
        >
          {t('connectors.verifyAndSave', 'Verify & Save')}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
