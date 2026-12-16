import { SUPPORTED_UI_LOCALES, type SupportedUiLocale, type UiLanguage } from '@cowoo/shared'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  ACCENT_COLORS,
  isMac,
  type AccentColor,
  type DocumentAppearance
} from '@/app-shell/use-document-theme'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useUiShellStore } from '@/state/ui-shell-store'
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsGroup'
import { QuickAskSettingsGroup } from './QuickAskSettingsGroup'
import { StayAwakeSettingsGroup } from './StayAwakeSettingsGroup'
import { ThemeModePicker } from './ThemeModePicker'
import { TypographySettings } from './TypographySettings'

interface GeneralSettingsSectionProps {
  readonly appearance: DocumentAppearance
  readonly language: UiLanguage
  onChangeLanguage(language: UiLanguage): void
}

const LANGUAGE_LABELS = {
  en: 'settings.languageEnglish',
  'zh-CN': 'settings.languageChinese',
  'zh-TW': 'settings.languageTraditionalChinese',
  ja: 'settings.languageJapanese',
  ko: 'settings.languageKorean',
  ru: 'settings.languageRussian',
  es: 'settings.languageSpanish',
  id: 'settings.languageIndonesian',
  th: 'settings.languageThai'
} satisfies Record<SupportedUiLocale, string>

export function GeneralSettingsSection({
  appearance,
  language,
  onChangeLanguage
}: GeneralSettingsSectionProps) {
  const { t } = useTranslation()
  const compactSidebar = useUiShellStore((s) => s.compactSidebar)
  const setCompactSidebar = useUiShellStore((s) => s.setCompactSidebar)
  const compactSidebarLabel = t('settings.compactSidebar', 'Compact sidebar')
  return (
    <SettingsSection title={t('settings.appearance', 'Appearance')}>
      <SettingsGroup title={t('settings.interfaceGroup')}>
        <SettingsRow
          label={t('settings.themeLabel')}
          control={<ThemeModePicker value={appearance.theme} onChange={appearance.setTheme} />}
        />
        <SettingsRow
          label={t('settings.accentColor')}
          control={
            <div
              className="flex items-center gap-2 rounded-full border border-border px-2 py-1.5"
              role="group"
              aria-label={t('settings.accentColor')}
            >
              {(Object.keys(ACCENT_COLORS) as AccentColor[]).map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-pressed={appearance.accent === color}
                  aria-label={t(`settings.accent_${color}`)}
                  title={t(`settings.accent_${color}`)}
                  className="grid size-6 place-items-center rounded-full text-white transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  style={{ backgroundColor: ACCENT_COLORS[color] }}
                  onClick={() => appearance.setAccent(color)}
                >
                  {appearance.accent === color && <Check className="size-3.5" />}
                </button>
              ))}
            </div>
          }
        />
        <SettingsRow
          label={t('settings.language')}
          control={
            <Select
              value={language}
              onValueChange={(value) => onChangeLanguage(value as UiLanguage)}
            >
              <SelectTrigger aria-label={t('settings.language')} className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="system">{t('settings.languageSystem')}</SelectItem>
                {SUPPORTED_UI_LOCALES.map((locale) => (
                  <SelectItem key={locale} value={locale}>
                    {t(LANGUAGE_LABELS[locale])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingsRow
          label={compactSidebarLabel}
          control={
            <Switch
              aria-label={compactSidebarLabel}
              checked={compactSidebar}
              onCheckedChange={setCompactSidebar}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup title={t('settings.typographyGroup')}>
        <TypographySettings appearance={appearance} />
      </SettingsGroup>
      <StayAwakeSettingsGroup />
      {isMac && (
        <SettingsGroup title={t('settings.advanced')}>
          <SettingsRow
            label={t('settings.fontSmoothing')}
            description={t('settings.fontSmoothingHint')}
            control={
              <Switch
                aria-label={t('settings.fontSmoothing')}
                checked={appearance.smoothing}
                onCheckedChange={appearance.setSmoothing}
              />
            }
          />
        </SettingsGroup>
      )}
      <QuickAskSettingsGroup />
    </SettingsSection>
  )
}
