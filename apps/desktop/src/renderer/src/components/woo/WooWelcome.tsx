import { useWooAutosave } from './onboarding/use-woo-autosave'
import { preferencesResource } from './onboarding/woo-preference-client'
import { useTranslation } from 'react-i18next'
import { WooAvatar } from './WooAvatar'

export function WooWelcome() {
  const { t } = useTranslation()
  const { draft } = useWooAutosave(preferencesResource, true)
  const name = draft?.preferences.name
  return (
    <div className="mb-6 flex flex-col items-center gap-2 px-4 text-center">
      <div className="woo-orbit relative mb-2 grid place-items-center">
        <WooAvatar className="size-24" />
      </div>
      <h1 className="max-w-full text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">
        {name ? t('wooExperience.hello', { name }) : t('woo.greeting', 'Hi, I’m Woo')}
      </h1>
      <p className="text-sm text-muted-foreground">
        {draft?.preferences.about
          ? t('wooExperience.intro')
          : t('woo.emptyConversation', 'What would you like to work on today?')}
      </p>
    </div>
  )
}
