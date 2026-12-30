import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DaemonWsEvent } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { startDaemonServer } from './daemon-http-server.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

async function connectWs(host: string, port: number, token: string) {
  const events: DaemonWsEvent[] = []
  const ws = new WebSocket(`ws://${host}:${port}/ws?token=${encodeURIComponent(token)}`)
  ws.on('message', (raw) => {
    events.push(JSON.parse(String(raw)) as DaemonWsEvent)
  })
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
  const waitForEvent = async <T extends DaemonWsEvent['kind']>(
    kind: T,
    predicate: (event: Extract<DaemonWsEvent, { kind: T }>) => boolean = () => true
  ): Promise<Extract<DaemonWsEvent, { kind: T }>> => {
    const deadline = Date.now() + 3_000
    while (Date.now() < deadline) {
      const match = events.find(
        (event): event is Extract<DaemonWsEvent, { kind: T }> =>
          event.kind === kind && predicate(event as Extract<DaemonWsEvent, { kind: T }>)
      )
      if (match) return match
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`Timed out waiting for WS event: ${kind}`)
  }
  return { ws, events, waitForEvent }
}

describe('daemon agent order routes', () => {
  it('enforces auth, validation, archived guard, and broadcasts project_agents_reordered on reorder & restore', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-agent-order-routes-'))
    tempDirs.push(root)
    const repoA = join(root, 'repo-a')
    const repoB = join(root, 'repo-b')
    mkdirSync(repoA)
    mkdirSync(repoB)

    const daemon = await startDaemonServer({ cowooHome: join(root, 'cowoo') })
    const base = `http://${daemon.host}:${daemon.port}`
    const request = (path: string, init?: RequestInit) =>
      fetch(`${base}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${daemon.token}`,
          'Content-Type': 'application/json',
          ...init?.headers
        }
      })

    const { ws, waitForEvent } = await connectWs(daemon.host, daemon.port, daemon.token)
    try {
      await waitForEvent('daemon_ready')

      const projARes = await request('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Alpha', repoPaths: [repoA], defaultWorkspaceMode: 'local' })
      })
      expect(projARes.status).toBe(201)
      const projA = (await projARes.json()) as {
        project: { id: string }
        manager: { id: string }
      }

      const projBRes = await request('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'Beta', repoPaths: [repoB], defaultWorkspaceMode: 'local' })
      })
      expect(projBRes.status).toBe(201)
      const projB = (await projBRes.json()) as {
        project: { id: string }
        manager: { id: string }
      }

      const devRes = await request(`/api/projects/${projA.project.id}/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Developer', engine: 'claude', model: null })
      })
      expect(devRes.status).toBe(201)
      const { agent: dev } = (await devRes.json()) as { agent: { id: string } }

      const uiRes = await request(`/api/projects/${projA.project.id}/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'UI', engine: 'claude', model: null })
      })
      expect(uiRes.status).toBe(201)
      const { agent: ui } = (await uiRes.json()) as { agent: { id: string } }

      const duplicate = await request(`/api/projects/${projA.project.id}/agents`, {
        method: 'POST',
        body: JSON.stringify({ name: 'developer', engine: 'claude' })
      })
      expect(duplicate.status).toBe(400)
      const rename = await request(`/api/agents/${ui.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: 'DEVELOPER' })
      })
      expect(rename.status).toBe(400)
      // Requires Bearer auth.
      const unauth = await fetch(`${base}/api/projects/${projA.project.id}/agents/order`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentIds: [ui.id, dev.id, projA.manager.id] })
      })
      expect(unauth.status).toBe(401)

      // 404 for unknown project.
      const notFound = await request('/api/projects/nonexistent/agents/order', {
        method: 'PUT',
        body: JSON.stringify({ agentIds: [ui.id] })
      })
      expect(notFound.status).toBe(404)

      // 400 for duplicate IDs.
      const dup = await request(`/api/projects/${projA.project.id}/agents/order`, {
        method: 'PUT',
        body: JSON.stringify({ agentIds: [ui.id, ui.id] })
      })
      expect(dup.status).toBe(400)

      // 400 for foreign project agent ID.
      const foreign = await request(`/api/projects/${projA.project.id}/agents/order`, {
        method: 'PUT',
        body: JSON.stringify({ agentIds: [ui.id, projB.manager.id] })
      })
      expect(foreign.status).toBe(400)

      // 200 on valid reorder + WS broadcast.
      const ok = await request(`/api/projects/${projA.project.id}/agents/order`, {
        method: 'PUT',
        body: JSON.stringify({ agentIds: [ui.id, dev.id, projA.manager.id] })
      })
      expect(ok.status).toBe(200)
      const okBody = (await ok.json()) as { agents: Array<{ id: string }>; agentIds: string[] }
      expect(okBody.agentIds).toEqual([ui.id, dev.id, projA.manager.id])
      expect(okBody.agents.map((a) => a.id)).toEqual([ui.id, dev.id, projA.manager.id])

      const reorderEvent = await waitForEvent(
        'project_agents_reordered',
        (event) =>
          event.projectId === projA.project.id &&
          event.agentIds.join(',') === [ui.id, dev.id, projA.manager.id].join(',')
      )
      expect(reorderEvent.agentIds).toEqual([ui.id, dev.id, projA.manager.id])

      // Archive and restore broadcasts project_agents_reordered placing restored agent at tail.
      expect(
        (
          await request(`/api/agents/${dev.id}/archive`, {
            method: 'PATCH',
            body: JSON.stringify({ archived: true })
          })
        ).status
      ).toBe(200)

      expect(
        (
          await request(`/api/agents/${dev.id}/archive`, {
            method: 'PATCH',
            body: JSON.stringify({ archived: false })
          })
        ).status
      ).toBe(200)

      const restoreOrderEvent = await waitForEvent(
        'project_agents_reordered',
        (event) =>
          event.projectId === projA.project.id &&
          event.agentIds.join(',') === [ui.id, projA.manager.id, dev.id].join(',')
      )
      expect(restoreOrderEvent.agentIds).toEqual([ui.id, projA.manager.id, dev.id])

      // 409 when project is archived.
      expect(
        (await request(`/api/projects/${projA.project.id}/archive`, { method: 'POST' })).status
      ).toBe(200)
      const archivedPut = await request(`/api/projects/${projA.project.id}/agents/order`, {
        method: 'PUT',
        body: JSON.stringify({ agentIds: [projA.manager.id, ui.id, dev.id] })
      })
      expect(archivedPut.status).toBe(409)
    } finally {
      ws.close()
      await daemon.close()
    }
  })
})
