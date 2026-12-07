import { engineDisplayName } from '@cowoo/shared'
import { agentPermissionModes, enginePreset } from '@cowoo/shared'
import type {
  EngineCliSettings,
  EngineModelCatalog,
  EngineProbeStatus,
  UpdateEngineCliSettingsInput
} from '@cowoo/shared'
import { Settings } from 'lucide-react'
import { memo, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { ModelSelect } from '@/components/agents/ModelSelect'
import { modelReasoningControl } from '@/components/agents/model-reasoning'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FoldContent } from '@/components/ui/fold-content'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import { engineVersionLabel, formatEnvLines, parseEnvLines } from './engine-cli-metadata'
import { EngineModelsDialog } from './EngineModelsDialog'

interface EngineCliRowProps {
  readonly grip?: ReactNode
  readonly probe: EngineProbeStatus
  readonly settings: EngineCliSettings
  readonly catalog?: EngineModelCatalog
  onUpdate(patch: UpdateEngineCliSettingsInput): Promise<void>
}

export const EngineCliRow = memo(function EngineCliRow({
  grip,
  probe,
  settings,
  catalog,
  onUpdate
}: EngineCliRowProps) {
  const { t } = useTranslation()
  const baseId = useId()
  const preset = enginePreset(probe.engine)
  const label = probe.engine.startsWith('custom:')
    ? engineDisplayName(probe.engine)
    : t(`engineNames.${probe.engine}`)
  const labelTone = probe.available ? 'text-foreground' : 'text-[#757575] dark:text-[#808080]'
  const savedEnvText = useMemo(() => formatEnvLines(settings.env), [settings.env])
  const [expanded, setExpanded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState(() => ({
    executableOverride: settings.executableOverride,
    extraArgs: settings.extraArgs,
    env: savedEnvText
  }))

  useEffect(() => {
    setDraft({
      executableOverride: settings.executableOverride,
      extraArgs: settings.extraArgs,
      env: savedEnvText
    })
  }, [settings.executableOverride, settings.extraArgs, savedEnvText])

  const dirty =
    draft.executableOverride.trim() !== settings.executableOverride ||
    draft.extraArgs.trim() !== settings.extraArgs ||
    draft.env.trim() !== savedEnvText.trim()

  const handleSaveFields = async () => {
    setSaving(true)
    try {
      await onUpdate({
        executableOverride: draft.executableOverride.trim(),
        extraArgs: draft.extraArgs.trim(),
        env: parseEnvLines(draft.env)
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="py-2">
      <div className="flex items-center justify-between gap-3 py-1">
        <div className="flex min-w-0 items-center gap-3">
          {grip}
          <EngineIcon engine={probe.engine} className={cn('size-6', labelTone)} />
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('text-sm font-semibold', labelTone)}>{label}</span>
              {probe.available ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-status-ready" />
                  <span className="font-mono" title={probe.version ?? undefined}>
                    {engineVersionLabel(probe.version) ?? t('workspace.installed')}
                  </span>
                </span>
              ) : (
                <Badge variant="outline">{t('workspace.notInstalled', 'Not installed')}</Badge>
              )}
            </div>
            {probe.executablePath && (
              <p className="select-text truncate text-xs text-muted-foreground">
                {probe.executablePath}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <EngineModelsDialog probe={probe} label={label} />
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('settings.configureEngine', { name: label })}
            aria-label={t('settings.configureEngine', { name: label })}
            aria-expanded={expanded}
            aria-controls={`${baseId}-settings`}
            onClick={() => setExpanded(!expanded)}
          >
            <Settings className="size-4" />
          </Button>
          <Switch
            disabled={!probe.available}
            checked={probe.available && settings.enabled}
            aria-label={t('settings.toggleEngine', 'Enable {{name}}', { name: label })}
            onCheckedChange={(checked) => void onUpdate({ enabled: checked })}
          />
        </div>
      </div>

      <div id={`${baseId}-settings`}>
        <FoldContent open={expanded}>
          <div className="mt-2.5 -mx-4 space-y-3 border-t border-border/70 bg-muted/30 px-4 py-3">
            <div className="grid grid-cols-2 gap-4">
              <FormField
                label={t('settings.cliExecutable', 'Executable Override')}
                htmlFor={`${baseId}-exec`}
              >
                <Input
                  id={`${baseId}-exec`}
                  value={draft.executableOverride}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, executableOverride: event.target.value }))
                  }
                  placeholder={probe.executablePath ?? preset.command ?? 'custom-acp'}
                  className="font-mono text-xs"
                />
              </FormField>

              <FormField label={t('settings.cliDefaultModel', 'Default Model')}>
                <ModelSelect
                  value={settings.defaultModel}
                  catalog={catalog}
                  reasoning={modelReasoningControl(
                    probe.engine,
                    settings.defaultModel,
                    catalog,
                    settings.defaultReasoning,
                    [],
                    (defaultReasoning) => void onUpdate({ defaultReasoning })
                  )}
                  onChange={(model) =>
                    void onUpdate({ defaultModel: model, defaultReasoning: null })
                  }
                  triggerClassName="text-xs"
                />
              </FormField>
            </div>

            <FormField
              label={t('settings.cliExtraArgs', 'Extra Launch Arguments')}
              htmlFor={`${baseId}-args`}
            >
              <Input
                id={`${baseId}-args`}
                value={draft.extraArgs}
                onChange={(event) =>
                  setDraft((prev) => ({ ...prev, extraArgs: event.target.value }))
                }
                placeholder="--verbose"
                className="font-mono text-xs"
              />
            </FormField>

            {agentPermissionModes(probe.engine).includes('auto') && (
              <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 bg-card px-3.5 py-2.5">
                <div className="space-y-0.5">
                  <div className="text-[13px] font-medium text-foreground">
                    {t('settings.cliAutoApprove', 'Use Auto mode by default')}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'settings.cliAutoApproveDesc',
                      'Let the engine review requests unless the agent has its own permission mode.'
                    )}
                  </p>
                </div>
                <Switch
                  checked={settings.autoApprove}
                  onCheckedChange={(checked) => void onUpdate({ autoApprove: checked })}
                />
              </div>
            )}

            <FormField
              label={t('settings.cliEnvVars', 'Environment Variables (KEY=VALUE per line)')}
              htmlFor={`${baseId}-env`}
            >
              <textarea
                id={`${baseId}-env`}
                rows={2}
                value={draft.env}
                onChange={(event) => setDraft((prev) => ({ ...prev, env: event.target.value }))}
                placeholder="HTTP_PROXY=http://127.0.0.1:7890"
                className="w-full rounded-md border border-input bg-muted/45 px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </FormField>

            {dirty && (
              <div className="flex justify-end">
                <Button size="sm" disabled={saving} onClick={() => void handleSaveFields()}>
                  {t('common.save', 'Save')}
                </Button>
              </div>
            )}
          </div>
        </FoldContent>
      </div>
    </div>
  )
})
