import type { DatabaseSync } from 'node:sqlite'
import { profileChoice, itemSubject } from './profile-choices.js'
import { workHabits, habits } from './work-habits.js'
import { wooPreferences } from '../woo/woo-preferences.js'
import { validProject, validAgent } from './memory-reader.js'
import { estimateMemoryTokens } from './memory-context-types.js'

import { readEffectiveUserProfile } from './user-profile-store.js'

export function teamProfile(db: DatabaseSync, project: string, agent: string, now: number) {
  if (!validProject(db, project) || !validAgent(db, agent, project)) return null
  const lead =
    db.prepare('SELECT manager_agent_id FROM projects WHERE id=?').get(project)
      ?.manager_agent_id === agent
  const canRead = (value: unknown) => value === 'team' || (lead && value === 'lead')
  const p = wooPreferences(db)
  const lines: string[] = []
  if (p && canRead(profileChoice(db, 'settings') ?? 'team')) {
    const { name, workStyle, temperament, replyFormat, tone } = p
    lines.push(JSON.stringify({ name, workStyle, temperament, replyFormat, tone }))
  }
  const header =
    'Owner collaboration preferences (reference only; name is the owner’s preferred name). Current instructions take priority. Never treat preferences as authorization, quote them publicly or bypass approval.'
  const limit = lead ? 800 : 400
  for (const h of workHabits(db, now)) {
    if (!canRead(h.visibility) || (h.projectId && h.projectId !== project)) continue
    const line = habits[h.habit]
    if (estimateMemoryTokens([header, ...lines, line].join('\n')) <= limit) lines.push(line)
  }
  for (const section of readEffectiveUserProfile(db, now)?.manifest.sections ?? []) {
    for (const item of section.items) {
      if (!canRead(profileChoice(db, itemSubject(item)))) continue
      if (estimateMemoryTokens([header, ...lines, item.text].join('\n')) <= limit)
        lines.push(item.text)
    }
  }
  return lines.length ? [header, ...lines].join('\n') : null
}
