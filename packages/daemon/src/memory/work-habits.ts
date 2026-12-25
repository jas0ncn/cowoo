import type { DatabaseSync } from 'node:sqlite'
import {
  WorkHabitSchema,
  ProfileVisibilitySchema,
  type WorkHabit,
  type WorkHabitView
} from '@cowoo/shared'
import { wooPreferences } from '../woo/woo-preferences.js'
import { observationText } from './profile-observations.js'
import { hashText } from './user-profile-renderer.js'

export const habits: Record<WorkHabit, string> = {
  small_commits:
    'Split code changes into small, independently reviewable commits when committing is requested.',
  verify_changes: 'Verify completed work and summarize the checks.',
  plan_first: 'Discuss significant design choices before implementing.',
  show_preview: 'Show an early preview for visual work.',
  brief_updates: 'Keep progress updates concise.',
  detailed_updates: 'Explain progress and tradeoffs in detail.',
  report_blockers: 'Surface material blockers promptly with a suggested next step.'
}

export function workHabits(db: DatabaseSync, now: number): WorkHabitView[] {
  const groups = new Map<
    WorkHabit,
    {
      threads: Set<string>
      projects: Set<string>
      texts: Set<string>
      latest: number
      evidence: WorkHabitView['evidence']
    }
  >()
  const rows = db
    .prepare(`SELECT a.name recipient,m.id,o.habit,o.observed_at,o.evidence_hash,m.content,m.thread_id,t.project_id
 FROM profile_observations o JOIN agents a ON a.id=o.agent_id JOIN messages m ON m.id=o.message_id JOIN threads t ON t.id=m.thread_id
 JOIN projects p ON p.id=t.project_id
 WHERE o.observed_at BETWEEN ? AND ? AND m.status='done' AND m.sender_type='user'
 AND m.origin_json IS NULL AND m.quote_json IS NULL AND t.hidden=0 AND t.archived_at IS NULL AND t.status<>'archived' AND m.turn_anchor=0
 AND p.archived_at IS NULL AND length(m.content)<=2000 ORDER BY o.observed_at DESC,o.rowid DESC LIMIT 512`)
    .all(now - 90 * 86400000, now)
  // Keep attribution with the first independent request, even when another project repeats it.
  for (const row of rows.toReversed()) {
    const parsed = WorkHabitSchema.safeParse(row.habit)
    if (!parsed.success || hashText(String(row.content)) !== row.evidence_hash) continue
    const request = observationText(String(row.content), String(row.recipient))
    if (request.includes('@')) continue
    const group = groups.get(parsed.data) ?? {
      threads: new Set<string>(),
      projects: new Set<string>(),
      texts: new Set<string>(),
      evidence: [] as WorkHabitView['evidence'],
      latest: Number(row.observed_at)
    }
    const text = request
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\p{P}]+/gu, '')
    if (group.texts.has(text)) continue
    group.texts.add(text)
    if (group.threads.has(String(row.thread_id))) continue
    group.latest = Number(row.observed_at)
    group.threads.add(String(row.thread_id))
    group.projects.add(String(row.project_id))
    if (group.evidence.length === 5) group.evidence.pop()
    group.evidence.unshift({
      threadId: String(row.thread_id),
      projectId: String(row.project_id),
      messageId: String(row.id),
      scene: String(row.thread_id),
      author: 'user',
      trust: 'owner',
      at: Number(row.observed_at)
    })
    groups.set(parsed.data, group)
  }
  const choices = new Map(
    db
      .prepare(
        "SELECT subject,visibility,updated_at FROM profile_choices WHERE subject LIKE 'habit:%'"
      )
      .all()
      .map((r) => [r.subject, r])
  )
  const result: WorkHabitView[] = []
  const reply = wooPreferences(db)?.replyFormat
  for (const habit of WorkHabitSchema.options) {
    const group = groups.get(habit)
    const choice = choices.get('habit:' + habit)
    if (choice?.visibility === 'forgotten' || (!group && !choice)) continue
    const observations = group?.threads.size ?? 0
    const projects = group?.projects.size ?? 0
    const opposite =
      habit === 'brief_updates'
        ? 'detailed_updates'
        : habit === 'detailed_updates'
          ? 'brief_updates'
          : null
    const conflict =
      opposite &&
      (groups.has(opposite) ||
        (choices.has('habit:' + opposite) &&
          choices.get('habit:' + opposite)?.visibility !== 'forgotten') ||
        (habit === 'brief_updates' ? reply === 'detail' : reply === 'summary'))
    const confirmed = !!choice
    const confidence = confirmed
      ? 1
      : conflict
        ? 0.35
        : Math.min(0.95, 0.25 + 0.18 * Math.min(observations, 3) + 0.08 * Math.min(projects, 2))
    const visibility = choice
      ? ProfileVisibilitySchema.parse(choice.visibility)
      : confidence < 0.85
        ? 'woo'
        : habit === 'report_blockers'
          ? 'lead'
          : 'team'
    result.push({
      habit,
      observations,
      evidence: group?.evidence ?? [],
      projects,
      confirmed,
      visibility,
      confidence,
      origin: confirmed ? 'explicit' : 'observed',
      lastConfirmedAt: confirmed ? Number(choice.updated_at) : group!.latest,
      ...(!confirmed && projects === 1 && confidence >= 0.85
        ? { projectId: [...group!.projects][0] }
        : {})
    })
  }
  return result
}

export function globalHabitLines(db: DatabaseSync, now: number) {
  return workHabits(db, now)
    .filter((h) => !h.projectId && (h.confirmed || h.confidence >= 0.85))
    .map((h) => (h.confirmed ? 'Owner confirmed: ' : 'Observed tendency: ') + habits[h.habit])
}
