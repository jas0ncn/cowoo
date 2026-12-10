import type { EngineProbeStatus } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EngineTerminalAuthDialog } from './EngineTerminalAuthDialog'

export function EngineSignedInButton({
  connected,
  mode,
  signingOut,
  onSignOut
}: {
  readonly connected: boolean
  readonly mode: NonNullable<EngineProbeStatus['signOutMode']>
  readonly signingOut: boolean
  readonly onSignOut: () => void
}) {
  const { t } = useTranslation()
  const signedIn = t('engineManagement.signedIn', 'Signed in')
  const signOut = t('engineManagement.signOut', 'Sign out')
  const signingOutLabel = t('engineManagement.signingOut', 'Signing out…')
  const terminal = mode === 'terminal'
  const disabled = !connected || signingOut
  const trigger = (
    <Button
      variant="ghost"
      size="sm"
      className="group inline-grid items-center justify-items-center hover:bg-white hover:text-destructive-on-white focus-visible:bg-white focus-visible:text-destructive-on-white [@media(hover:none)]:bg-white [@media(hover:none)]:text-destructive-on-white motion-reduce:transition-none"
      aria-label={signOut}
      disabled={disabled}
      aria-busy={signingOut}
      onClick={terminal ? undefined : onSignOut}
    >
      {signingOut ? (
        signingOutLabel
      ) : (
        <>
          <span
            aria-hidden="true"
            className="col-start-1 row-start-1 opacity-100 motion-safe:transition-opacity motion-safe:duration-150 group-hover:opacity-0 group-focus-visible:opacity-0 [@media(hover:none)]:opacity-0"
          >
            {signedIn}
          </span>
          <span
            aria-hidden="true"
            className="col-start-1 row-start-1 opacity-0 motion-safe:transition-opacity motion-safe:duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
          >
            {signOut}
          </span>
        </>
      )}
    </Button>
  )

  return (
    <>
      <span role="status" className="sr-only">
        {signingOut ? signingOutLabel : signedIn}
      </span>
      {terminal ? (
        <EngineTerminalAuthDialog
          action="sign-out"
          disabled={disabled}
          trigger={trigger}
          onConfirm={onSignOut}
        />
      ) : (
        trigger
      )}
    </>
  )
}
