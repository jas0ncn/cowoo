import type { EngineInstallPreview } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'

export function EngineInstallDetails({ preview }: { readonly preview: EngineInstallPreview }) {
  const { t } = useTranslation()
  const source =
    preview.source === 'npm'
      ? preview.packageName
        ? t('engineManagement.npmSourceWithPackage', 'npm registry ({{packageName}})', {
            packageName: preview.packageName
          })
        : t('engineManagement.npmSource', 'npm registry')
      : preview.source === 'antigravity'
        ? t('engineManagement.antigravitySource', 'Google Antigravity')
        : preview.source === 'trae'
          ? t('engineManagement.traeSource', 'TRAE')
          : t('engineManagement.cursorSource', 'Cursor')

  return (
    <div className="space-y-3 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-muted-foreground">
          {t('engineManagement.downloadSource', 'Download source')}
        </dt>
        <dd className="min-w-0 break-all">{source}</dd>
        <dt className="text-muted-foreground">
          {t('engineManagement.installDirectory', 'Your Cowoo engine folder')}
        </dt>
        <dd className="min-w-0 select-text break-all font-mono">{preview.installDirectory}</dd>
      </dl>
      {preview.runtime === 'node' && (
        <p>
          {t(
            'engineManagement.downloadRuntime',
            'Cowoo will also install Node.js for this engine.'
          )}
        </p>
      )}
      <p>
        {preview.selectsManaged
          ? t(
              'engineManagement.selectAfterInstall',
              'After verification, Cowoo will use this version for new tasks.'
            )
          : t(
              'engineManagement.keepSelection',
              'Cowoo will keep using your currently selected version.'
            )}
      </p>
      {preview.requiresSignIn && (
        <p>
          {t('engineManagement.providerSignIn', 'Sign in through the provider’s CLI if prompted.')}
        </p>
      )}
    </div>
  )
}
