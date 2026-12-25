import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CLI_EXIT_CODES, CliAuthError, resolveDaemonConnection, runCowooCli } from './index.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

const failFetch: typeof fetch = async () => {
  throw new Error('daemon should not be called')
}

const mockHelpFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ capabilities: ['status.health', 'thread.send'] }), {
    status: 200
  })

describe('@cowoo/cli', () => {
  it('enforces the no-fallback rule when COWOO_TURN_TOKEN is set', () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-cli-home-'))
    tempDirs.push(home)
    writeFileSync(
      join(home, 'daemon.json'),
      JSON.stringify({
        pid: process.pid,
        host: '127.0.0.1',
        port: 4321,
        token: 'master-secret-token-1234',
        startedAt: Date.now(),
        appVersion: '0.0.1'
      })
    )

    // Without COWOO_DAEMON_URL, must throw instead of falling back to daemon.json.
    expect(() =>
      resolveDaemonConnection({
        COWOO_HOME: home,
        COWOO_TURN_TOKEN: 'turn-secret'
      })
    ).toThrow(CliAuthError)

    // With COWOO_DAEMON_URL, uses agent_turn mode and never reads master-secret.
    expect(
      resolveDaemonConnection({
        COWOO_HOME: home,
        COWOO_TURN_TOKEN: 'turn-secret',
        COWOO_DAEMON_URL: 'http://127.0.0.1:9999/'
      })
    ).toEqual({
      baseUrl: 'http://127.0.0.1:9999',
      token: 'turn-secret',
      mode: 'agent_turn'
    })

    // Without COWOO_TURN_TOKEN, resolves master daemon.json.
    expect(resolveDaemonConnection({ COWOO_HOME: home })).toEqual({
      baseUrl: 'http://127.0.0.1:4321',
      token: 'master-secret-token-1234',
      mode: 'master'
    })
  })

  it('filters --help dynamically using /api/cli/context capabilities', async () => {
    let stdout = ''
    let stderr = ''

    const code = await runCowooCli(
      ['--help'],
      {
        stdout: (text) => {
          stdout += text
        },
        stderr: (text) => {
          stderr += text
        }
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 't', mode: 'agent_turn' },
        fetchImpl: mockHelpFetch
      }
    )

    expect(code).toBe(CLI_EXIT_CODES.ok)
    expect(stderr).toBe('')
    expect(stdout).toContain('status')
    expect(stdout).toContain('thread')
    expect(stdout).not.toContain('browser')
    expect(stdout).not.toContain('work')
  })

  it('sends stdin Markdown and Idempotency-Key for thread send, and maps 403/network errors to exit codes', async () => {
    const captured: Array<{ url: string; method?: string; headers: Headers; body?: string }> = []
    const mockFetch: typeof fetch = async (input, init) => {
      captured.push({
        url: String(input),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined
      })
      return new Response(JSON.stringify({ message_id: 'msg-1' }), { status: 200 })
    }

    let stdout = ''
    const code = await runCowooCli(
      ['thread', 'send', '--stdin', '--idempotency-key', 'idem-42', '--json'],
      {
        stdin: 'Hello **world**\nline 2',
        stdout: (text) => {
          stdout += text
        },
        stderr: () => {}
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: mockFetch
      }
    )

    expect(code).toBe(CLI_EXIT_CODES.ok)
    expect(JSON.parse(stdout)).toEqual({ message_id: 'msg-1' })
    expect(captured[0]?.url).toBe('http://127.0.0.1:1234/api/threads/current/publications')
    expect(captured[0]?.method).toBe('POST')
    expect(captured[0]?.headers.get('authorization')).toBe('Bearer turn-tok')
    expect(captured[0]?.headers.get('idempotency-key')).toBe('idem-42')
    expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({ text: 'Hello **world**\nline 2' })

    const deniedCode = await runCowooCli(
      ['work', 'project'],
      { stdout: () => {}, stderr: () => {} },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
      }
    )
    expect(deniedCode).toBe(CLI_EXIT_CODES.unauthorized)

    const downCode = await runCowooCli(
      ['status'],
      { stdout: () => {}, stderr: () => {} },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: async () => {
          throw new TypeError('fetch failed')
        }
      }
    )
    expect(downCode).toBe(CLI_EXIT_CODES.unreachable)
  })

  it('prints synced package version for version, --version, and -v without contacting daemon', async () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')
    ) as { version: string }

    for (const args of [['version'], ['--version'], ['-v']]) {
      let stdout = ''
      const code = await runCowooCli(
        args,
        {
          stdout: (text) => {
            stdout += text
          },
          stderr: () => {}
        },
        { fetchImpl: failFetch }
      )
      expect(code).toBe(CLI_EXIT_CODES.ok)
      expect(stdout.trim()).toBe(pkg.version)
    }

    let jsonOut = ''
    const jsonCode = await runCowooCli(
      ['version', '--json'],
      {
        stdout: (text) => {
          jsonOut += text
        },
        stderr: () => {}
      },
      { fetchImpl: failFetch }
    )
    expect(jsonCode).toBe(CLI_EXIT_CODES.ok)
    expect(JSON.parse(jsonOut)).toEqual({ version: pkg.version })
  })

  it('builds thread create payloads with --subdir, --create-subdir, repeatable --opening-message, and validates bad combinations', async () => {
    const captured: Array<{ url: string; method?: string; headers: Headers; body?: string }> = []
    const mockFetch: typeof fetch = async (input, init) => {
      captured.push({
        url: String(input),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined
      })

      return new Response(
        JSON.stringify({
          thread_id: 't-1',
          title: 'Web Debug',
          link: 'cowoo-thread:p-1/t-1',
          local_workspace_subpath: 'apps/web'
        }),
        { status: 201 }
      )
    }

    let stdout = ''
    const okCode = await runCowooCli(
      [
        'thread',
        'create',
        '--title',
        'Web Debug',
        '--subdir',
        'apps/web',
        '--create-subdir',
        '--opening-message',
        '@FE inspect styles',
        '--opening-message',
        '@QA verify fix',
        '--json'
      ],
      {
        stdout: (text) => {
          stdout += text
        },
        stderr: () => {}
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        defaultIdempotencyKey: 'auto-idem-1',
        fetchImpl: mockFetch
      }
    )

    expect(okCode).toBe(CLI_EXIT_CODES.ok)
    expect(JSON.parse(stdout)).toMatchObject({
      thread_id: 't-1',
      local_workspace_subpath: 'apps/web'
    })
    expect(captured[0]?.url).toBe('http://127.0.0.1:1234/api/projects/current/threads')
    expect(captured[0]?.headers.get('idempotency-key')).toBe('auto-idem-1')
    expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({
      title: 'Web Debug',
      localWorkspace: { mode: 'create', path: 'apps/web' },
      openingMessages: ['@FE inspect styles', '@QA verify fix']
    })

    // --create-subdir without --subdir exits with usage code 2.
    let err1 = ''
    const badComboCode = await runCowooCli(
      ['thread', 'create', '--title', 'Bad', '--create-subdir'],
      {
        stdout: () => {},
        stderr: (text) => {
          err1 += text
        }
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: failFetch
      }
    )
    expect(badComboCode).toBe(CLI_EXIT_CODES.usage)
    expect(err1).toContain('--create-subdir requires --subdir')

    // Empty --subdir exits with usage code 2.
    let err2 = ''
    const emptySubdirCode = await runCowooCli(
      ['thread', 'create', '--title', 'Bad', '--subdir', '   '],
      {
        stdout: () => {},
        stderr: (text) => {
          err2 += text
        }
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: failFetch
      }
    )
    expect(emptySubdirCode).toBe(CLI_EXIT_CODES.usage)
    expect(err2).toContain('--subdir')
  })

  it('calls GET /api/projects/current/subdirectories for project subdirs and renders verb-level --help flags', async () => {
    const capturedUrls: string[] = []
    const subdirsCode = await runCowooCli(
      ['project', 'subdirs', '--query', 'apps', '--json'],
      { stdout: () => {}, stderr: () => {} },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: async (input) => {
          capturedUrls.push(String(input))
          return new Response(
            JSON.stringify({ rootPath: '/repo', rootName: 'repo', subdirectories: [] }),
            { status: 200 }
          )
        }
      }
    )
    expect(subdirsCode).toBe(CLI_EXIT_CODES.ok)
    expect(capturedUrls[0]).toBe('http://127.0.0.1:1234/api/projects/current/subdirectories?q=apps')

    let threadCreateHelp = ''
    const helpCode1 = await runCowooCli(
      ['thread', 'create', '--help'],
      {
        stdout: (text) => {
          threadCreateHelp += text
        },
        stderr: () => {}
      },
      { fetchImpl: failFetch }
    )
    expect(helpCode1).toBe(CLI_EXIT_CODES.ok)
    expect(threadCreateHelp).toContain('thread create')
    expect(threadCreateHelp).not.toContain('thread list')
    expect(threadCreateHelp).toContain('--subdir <value>')
    expect(threadCreateHelp).toContain('--create-subdir')
    expect(threadCreateHelp).toContain('--opening-message <value>')
    expect(threadCreateHelp).toContain('(repeatable)')

    let projectSubdirsHelp = ''
    const helpCode2 = await runCowooCli(
      ['project', 'subdirs', '--help'],
      {
        stdout: (text) => {
          projectSubdirsHelp += text
        },
        stderr: () => {}
      },
      { fetchImpl: failFetch }
    )
    expect(helpCode2).toBe(CLI_EXIT_CODES.ok)
    expect(projectSubdirsHelp).toContain('project subdirs')
    expect(projectSubdirsHelp).not.toContain('project list')
    expect(projectSubdirsHelp).toContain('--query <value>')
  })

  it('builds automation create and update requests with run-context, thread, prompt, and enable flags', async () => {
    const captured: Array<{ url: string; method?: string; body?: string }> = []
    const mockFetch: typeof fetch = async (input, init) => {
      captured.push({
        url: String(input),
        method: init?.method,
        body: typeof init?.body === 'string' ? init.body : undefined
      })
      return new Response(JSON.stringify({ automation: { id: 'auto-1' } }), { status: 201 })
    }

    let stdout = ''
    const createCode = await runCowooCli(
      [
        'automation',
        'create',
        '--name',
        'Review changes',
        '--schedule',
        '@hourly',
        '--agent',
        'agent-1',
        '--run-context',
        'fixed_thread',
        '--thread',
        'current',
        '--disabled',
        'Summarize new review comments.',
        '--json'
      ],
      {
        stdout: (text) => {
          stdout += text
        },
        stderr: () => {}
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: mockFetch
      }
    )
    expect(createCode).toBe(CLI_EXIT_CODES.ok)
    expect(JSON.parse(stdout)).toEqual({ automation: { id: 'auto-1' } })
    expect(captured[0]?.url).toBe('http://127.0.0.1:1234/api/automations')
    expect(captured[0]?.method).toBe('POST')
    expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({
      name: 'Review changes',
      prompt: 'Summarize new review comments.',
      schedule: '@hourly',
      agentId: 'agent-1',
      runContext: 'fixed_thread',
      threadId: 'current',
      enabled: false
    })

    let updateStdout = ''
    const updateCode = await runCowooCli(
      ['automation', 'update', 'auto-1', '--schedule', '0 9 * * *', '--enable', '--stdin', '--json'],
      {
        stdin: 'Updated review prompt.',
        stdout: (text) => {
          updateStdout += text
        },
        stderr: () => {}
      },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: mockFetch
      }
    )
    expect(updateCode).toBe(CLI_EXIT_CODES.ok)
    expect(updateStdout).toContain('auto-1')
    expect(captured[1]?.url).toBe('http://127.0.0.1:1234/api/automations/auto-1')
    expect(captured[1]?.method).toBe('PATCH')
    expect(JSON.parse(captured[1]?.body ?? '{}')).toEqual({
      schedule: '0 9 * * *',
      enabled: true,
      prompt: 'Updated review prompt.'
    })

    const usageErrors: Array<[string[], string]> = [
      [['automation', 'create', '--name', 'X', '--schedule', '@hourly', '--agent', 'a'], 'Provide automation instructions'],
      [['automation', 'update', 'auto-1'], 'Provide at least one field'],
      [['automation', 'update', 'auto-1', '--enable', '--disable'], 'Use only one of'],
      [['automation', 'update', 'auto-1', '--run-context', 'thread'], '--run-context must be']
    ]
    for (const [args, message] of usageErrors) {
      let stderr = ''
      const code = await runCowooCli(
        args,
        {
          stdout: () => {},
          stderr: (text) => {
            stderr += text
          }
        },
        {
          connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
          fetchImpl: failFetch
        }
      )
      expect(code).toBe(CLI_EXIT_CODES.usage)
      expect(stderr).toContain(message)
    }
  })

  it('builds connector configure, pairing, channel connect, and binding manage requests', async () => {
    const captured: Array<{ url: string; method?: string; body?: string }> = []
    const mockFetch: typeof fetch = async (input, init) => {
      captured.push({
        url: String(input),
        method: init?.method,
        body: typeof init?.body === 'string' ? init.body : undefined
      })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    const run = (args: string[], mode: 'agent_turn' | 'master' = 'agent_turn') =>
      runCowooCli(
        [...args, '--json'],
        { stdout: () => {}, stderr: () => {} },
        {
          connection: { baseUrl: 'http://127.0.0.1:1234', token: 'tok', mode },
          fetchImpl: mockFetch
        }
      )

    expect(
      await run([
        'connector',
        'configure-bot',
        '--scope',
        'agent',
        '--agent-name',
        'FE',
        '--default-project',
        'p1'
      ])
    ).toBe(CLI_EXIT_CODES.ok)
    expect(captured[0]).toMatchObject({
      url: 'http://127.0.0.1:1234/api/connectors/feishu/auth-sessions',
      method: 'POST'
    })
    expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({
      scope: 'agent',
      agentName: 'FE',
      defaultProjectId: 'p1'
    })

    expect(await run(['connector', 'pair'])).toBe(CLI_EXIT_CODES.ok)
    expect(captured[1]).toMatchObject({
      url: 'http://127.0.0.1:1234/api/connectors/feishu/pairing',
      method: 'POST'
    })

    expect(
      await run(['connector', 'connect-project', '--group-name', 'Growth'])
    ).toBe(CLI_EXIT_CODES.ok)
    expect(captured[2]).toMatchObject({
      url: 'http://127.0.0.1:1234/api/connectors/feishu/projects/current/connect',
      method: 'POST'
    })
    expect(JSON.parse(captured[2]?.body ?? '{}')).toEqual({ groupName: 'Growth' })

    expect(
      await run(['connector', 'connect-project', '--project', 'p1'], 'master')
    ).toBe(CLI_EXIT_CODES.ok)
    expect(captured[3]?.url).toBe(
      'http://127.0.0.1:1234/api/connectors/feishu/projects/p1/connect'
    )

    expect(await run(['connector', 'connect-thread'])).toBe(CLI_EXIT_CODES.ok)
    expect(captured[4]).toMatchObject({
      url: 'http://127.0.0.1:1234/api/connectors/feishu/threads/current/connect',
      method: 'POST'
    })

    expect(await run(['connector', 'manage', 'pause', '--binding', 'b1'])).toBe(CLI_EXIT_CODES.ok)
    expect(captured[5]).toMatchObject({
      url: 'http://127.0.0.1:1234/api/connectors/bindings/b1',
      method: 'PATCH'
    })
    expect(JSON.parse(captured[5]?.body ?? '{}')).toEqual({ action: 'pause' })

    expect(
      await run(['connector', 'manage', 'disconnect', '--binding', 'b1', '--provider', 'feishu'])
    ).toBe(CLI_EXIT_CODES.ok)
    expect(captured[6]).toMatchObject({
      url: 'http://127.0.0.1:1234/api/connectors/bindings/b1?provider=feishu',
      method: 'DELETE'
    })

    expect(await run(['connector', 'manage', 'pause'])).toBe(CLI_EXIT_CODES.usage)
    expect(await run(['connector', 'manage', 'invalid', '--binding', 'b1'])).toBe(
      CLI_EXIT_CODES.usage
    )
  })

  it('builds channel message requests with optional attachment downloads', async () => {
    const capturedUrls: string[] = []
    const code = await runCowooCli(
      ['channel', 'message', 'om_123', '--download-attachments', '--json'],
      { stdout: () => {}, stderr: () => {} },
      {
        connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn-tok', mode: 'agent_turn' },
        fetchImpl: async (input) => {
          capturedUrls.push(String(input))
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        }
      }
    )
    expect(code).toBe(CLI_EXIT_CODES.ok)
    expect(capturedUrls[0]).toBe(
      'http://127.0.0.1:1234/api/threads/current/channel-history/messages/om_123?downloadAttachments=true'
    )
  })
})

it('never falls back to operator capabilities for empty or rejected turn credentials', async () => {
  expect(() =>
    resolveDaemonConnection({
      COWOO_TURN_TOKEN: ' ',
      COWOO_DAEMON_URL: 'http://localhost',
      COWOO_DAEMON_TOKEN: 'operator'
    })
  ).toThrow(CliAuthError)
  for (const args of [['--help'], ['project', '--help']]) {
    let output = ''
    const code = await runCowooCli(
      args,
      {
        stdout: (s) => {
          output += s
        },
        stderr: () => {}
      },
      {
        connection: { baseUrl: 'http://localhost', token: 'expired', mode: 'agent_turn' },
        fetchImpl: async () => new Response(null, { status: 403 })
      }
    )
    expect(code).toBe(CLI_EXIT_CODES.unauthorized)
    expect(output).toBe('')
  }
})

it('sends only the structured observation under the active turn token', async () => {
  const body = { habit: 'verify_changes' }
  const code = await runCowooCli(
    ['memory', 'observe-user', '--stdin', '--json'],
    { stdin: JSON.stringify(body), stdout: () => {}, stderr: () => {} },
    {
      connection: { baseUrl: 'http://127.0.0.1:1234', token: 'turn', mode: 'agent_turn' },
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('http://127.0.0.1:1234/api/memories/observe-user')
        expect(init?.method).toBe('POST')
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer turn')
        expect(JSON.parse(String(init?.body))).toEqual(body)
        return Response.json({ status: 'received' })
      }
    }
  )
  expect(code).toBe(CLI_EXIT_CODES.ok)
})
