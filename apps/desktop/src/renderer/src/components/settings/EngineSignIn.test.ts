import { createDefaultEngineCliSettings, type EngineProbeStatus } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const { authentication } = vi.hoisted(() => ({ authentication: vi.fn() }))
vi.mock('./use-engine-authentication', () => ({ useEngineAuthentication: authentication }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback })
}))

import { EngineSignIn } from './EngineSignIn'

function render(
  modes: Pick<EngineProbeStatus, 'signInMode' | 'signOutMode'> &
    Partial<Pick<EngineProbeStatus, 'engine'>>,
  status: 'signed-in' | 'signed-out' = 'signed-out',
  signInOperation?: 'running' | 'failed'
) {
  authentication.mockReturnValue({ connected: true, status, signInOperation })
  const probe: EngineProbeStatus = {
    engine: 'antigravity',
    transport: 'acp',
    available: true,
    executablePath: '/usr/bin/agy',
    version: '1.5.27',
    supportsSignIn: true,
    supportsSignOut: true,
    ...modes
  }
  return renderToStaticMarkup(
    createElement(EngineSignIn, {
      probe,
      settings: createDefaultEngineCliSettings().antigravity
    })
  )
}

it('requires a confirmation dialog for Antigravity terminal sign-in', () => {
  const terminal = render({ signInMode: 'terminal' })
  expect(terminal).toContain('>Sign in via terminal</button>')
  expect(terminal).toContain('aria-haspopup="dialog"')
  expect(terminal).not.toContain('>Sign in</button>')
  const background = render({ engine: 'claude', signInMode: 'background' })
  expect(background).toContain('>Sign in</button>')
  expect(background).not.toContain('aria-haspopup="dialog"')
  const pi = render({ engine: 'pi', signInMode: 'terminal' })
  expect(pi).toContain('>Sign in via terminal</button>')
  expect(pi).not.toContain('aria-haspopup="dialog"')
})

it('uses Sign out in both modes and requires a dialog only for a terminal sign-out', () => {
  const terminal = render({ signInMode: 'background', signOutMode: 'terminal' }, 'signed-in')
  expect(terminal).toContain('aria-label="Sign out"')
  expect(terminal).toContain('aria-haspopup="dialog"')
  expect(terminal).not.toContain('>Sign in</button>')
  const background = render({ signOutMode: 'background' }, 'signed-in')
  expect(background).toContain('aria-label="Sign out"')
  expect(background).not.toContain('aria-haspopup="dialog"')
})

it('omits the signed-out status while a login action is visible', () => {
  for (const signInMode of ['background', 'terminal'] as const) {
    expect(render({ signInMode })).not.toContain('>Signed out</span>')
  }
})

it('keeps status available when an older daemon reports capabilities without modes', () => {
  const signedIn = render({}, 'signed-in')
  expect(signedIn).toContain('>Signed in</span>')
  expect(signedIn).not.toContain('aria-label="Sign out')
  const signedOut = render({})
  expect(signedOut).toContain('>Signed out</span>')
  expect(signedOut).not.toContain('>Sign in</button>')
})

it('only offers terminal fallback for a pending or failed background login', () => {
  for (const signInOperation of ['running', 'failed'] as const) {
    expect(render({ signInMode: 'background' }, 'signed-out', signInOperation)).toContain(
      '>Sign in via terminal</button>'
    )
  }
  expect(render({ signInMode: 'background' })).not.toContain('>Sign in via terminal</button>')
})
