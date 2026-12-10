import type { EngineCliSettings, EngineProbeStatus } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EngineSignedInButton } from './EngineSignedInButton'
import { EngineTerminalAuthDialog } from './EngineTerminalAuthDialog'
import { useEngineAuthentication } from './use-engine-authentication'

export function EngineSignIn({
  probe,
  settings
}: {
  readonly probe: EngineProbeStatus
  readonly settings: EngineCliSettings
}) {
  const { t } = useTranslation()
  const {
    connected,
    status,
    launch,
    terminalSignOut,
    action,
    refreshing,
    signInOperation,
    error,
    refresh,
    submit
  } = useEngineAuthentication(probe, settings)
  const signedIn = status === 'signed-in'
  const signInMode = probe.supportsSignIn ? probe.signInMode : undefined
  const signOutMode = probe.supportsSignOut ? probe.signOutMode : undefined
  const isAntigravity = probe.engine === 'antigravity'
  const confirmTerminalSignIn = isAntigravity && signInMode === 'terminal'
  const showSignIn = !signedIn && Boolean(signInMode)
  const showStatus = status !== 'signed-out' || !showSignIn
  const checkingFirstStatus = connected && status === undefined
  const waitingForBrowser = signInMode === 'background' && signInOperation === 'running'
  const showBrowserInstructions = !signedIn && (waitingForBrowser || launch?.mode === 'background')
  const offerTerminal =
    !signedIn &&
    signInMode === 'background' &&
    (waitingForBrowser || signInOperation === 'failed' || error === 'sign-in')
  const signInLabel =
    signInMode === 'terminal'
      ? t('engineManagement.signInInTerminal', 'Sign in via terminal')
      : t('engineManagement.signIn', 'Sign in')
  const signInDisabled = !connected || Boolean(action) || waitingForBrowser
  const signInButton = signInMode && (
    <Button
      variant="secondary"
      size="sm"
      disabled={signInDisabled}
      onClick={confirmTerminalSignIn ? undefined : () => void submit('sign-in', signInMode)}
    >
      {action === 'sign-in'
        ? t('engineManagement.signInStarting', 'Starting sign-in…')
        : waitingForBrowser
          ? t('engineManagement.browserSignInPending', 'Waiting for browser…')
          : signInLabel}
    </Button>
  )
  const errors = {
    'sign-in': t('engineManagement.signInFailed', 'Could not start sign-in. Try again.'),
    'sign-out': t('engineManagement.signOutFailed', 'Could not sign out. Try again.'),
    refresh: t('engineManagement.signInRefreshFailed', 'Could not check sign-in status. Try again.')
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
      {checkingFirstStatus ? (
        <span role="status" className="text-xs text-muted-foreground">
          {t('engineManagement.signInRefreshing', 'Checking…')}
        </span>
      ) : signedIn && signOutMode ? (
        <EngineSignedInButton
          connected={connected}
          mode={signOutMode}
          signingOut={action === 'sign-out'}
          onSignOut={() => void submit('sign-out', signOutMode)}
        />
      ) : (
        <>
          {showSignIn &&
            signInButton &&
            (confirmTerminalSignIn ? (
              <EngineTerminalAuthDialog
                action="sign-in"
                disabled={signInDisabled}
                trigger={signInButton}
                onConfirm={() => void submit('sign-in', 'terminal')}
              />
            ) : (
              signInButton
            ))}
          {showStatus && (
            <span role="status" className="text-xs text-muted-foreground">
              {signedIn
                ? t('engineManagement.signedIn', 'Signed in')
                : status === 'signed-out'
                  ? t('engineManagement.signedOut', 'Signed out')
                  : t('engineManagement.signInUnknown', 'Sign-in status unknown')}
            </span>
          )}
        </>
      )}
      {offerTerminal && (
        <Button
          variant="secondary"
          size="sm"
          disabled={!connected || Boolean(action)}
          onClick={() => void submit('sign-in', 'terminal')}
        >
          {t('engineManagement.signInInTerminal', 'Sign in via terminal')}
        </Button>
      )}
      {!checkingFirstStatus && (
        <Button
          variant="ghost"
          size="sm"
          disabled={!connected || refreshing || Boolean(action)}
          onClick={() => void refresh()}
        >
          {refreshing
            ? t('engineManagement.signInRefreshing', 'Checking…')
            : t('engineManagement.signInRefresh', 'Refresh sign-in status')}
        </Button>
      )}
      {showBrowserInstructions ? (
        <p role="status" className="basis-full text-xs text-muted-foreground">
          {t(
            'engineManagement.browserSignInInstructions',
            'Complete sign-in in your browser, then return here.'
          )}
        </p>
      ) : (
        launch && (
          <p role="status" className="basis-full text-xs text-muted-foreground">
            <EngineTerminalSignInInstructions engine={probe.engine} />
          </p>
        )
      )}
      {terminalSignOut && (
        <p role="status" className="basis-full text-xs text-muted-foreground">
          {t(
            'engineManagement.terminalSignOutInstructions',
            'In the engine terminal, enter /logout, then return here to refresh the status.'
          )}
        </p>
      )}
      {(error || signInOperation === 'failed') && (
        <p role="alert" className="basis-full text-xs text-destructive">
          {error
            ? errors[error]
            : t(
                'engineManagement.signInProcessFailed',
                'Provider sign-in did not complete. Try again.'
              )}
        </p>
      )}
    </div>
  )
}

function EngineTerminalSignInInstructions({
  engine
}: {
  readonly engine: EngineProbeStatus['engine']
}) {
  const { t } = useTranslation()
  switch (engine) {
    case 'antigravity':
      return t(
        'engineManagement.antigravitySignInInstructions',
        'Complete Google sign-in in your browser. If you receive an authorization code, paste it into the same terminal. Then return here to refresh the status.'
      )
    case 'pi':
      return t(
        'engineManagement.piSignInInstructions',
        'In the Pi terminal, enter /login and complete sign-in, then refresh the status.'
      )
    default:
      return t(
        'engineManagement.signInInstructions',
        'Complete sign-in in the provider CLI or browser, then refresh the status.'
      )
  }
}
