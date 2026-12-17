import { useTranslation } from 'react-i18next'

const token = '__COWOO_SHORTCUT__'

export function ShortcutInlineText({ shortcut }: { shortcut: string }) {
  const { t } = useTranslation()
  const [before, after] = t('welcome.screenSnapBody', { shortcut: token }).split(token)
  return (
    <>
      {before}
      <kbd className="inline-flex whitespace-nowrap rounded border border-foreground/15 bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground">
        {shortcut}
      </kbd>
      {after}
    </>
  )
}
