import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'

export function EngineTerminalAuthDialog({
  action,
  disabled,
  trigger,
  onConfirm
}: {
  readonly action: 'sign-in' | 'sign-out'
  readonly disabled: boolean
  readonly trigger: ReactElement
  readonly onConfirm: () => void
}) {
  const { t } = useTranslation()
  const signingIn = action === 'sign-in'

  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {signingIn
              ? t('engineManagement.terminalSignInTitle', 'Sign in?')
              : t('engineManagement.terminalSignOutTitle', 'Sign out?')}
          </DialogTitle>
          <DialogDescription>
            {signingIn
              ? t(
                  'engineManagement.terminalSignInDescription',
                  'Open the engine in a terminal to complete sign-in.'
                )
              : t(
                  'engineManagement.terminalSignOutDescription',
                  'This engine needs a terminal to sign out. Open it to complete sign-out.'
                )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">{t('common.cancel', 'Cancel')}</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button disabled={disabled} onClick={onConfirm}>
              {t('engineManagement.openAuthTerminal', 'Open Terminal')}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
