import type { Agent, DaemonRuntimeInfo, Project, Thread } from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'
import type { ScreenSnapProject } from './resolve-snap-target'

export async function loadScreenSnapRoster(
  daemon: DaemonRuntimeInfo | null
): Promise<ScreenSnapProject[]> {
  if (!daemon) return []
  const { projects } = await daemonFetch<{ projects: Project[] }>(daemon, '/api/projects')
  const results = await Promise.allSettled(
    projects.map(async (project) => {
      const [{ agents }, { threads }] = await Promise.all([
        daemonFetch<{ agents: Agent[] }>(daemon, `/api/projects/${project.id}/agents`),
        daemonFetch<{ threads: Thread[] }>(daemon, `/api/projects/${project.id}/threads`)
      ])
      return { project, agents, threads }
    })
  )
  return results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
}
