import { it, expect } from 'vitest'
import type { WorkHabit } from '@cowoo/shared'
import { memoryFixture } from './memory-fixture.test-support.js'
import { observeUser } from './profile-observations.js'
import { workHabits, globalHabitLines } from './work-habits.js'
import { teamProfile } from './team-profile.js'

it('requires independent evidence, limits single-project habits and drops changed or expired evidence', () => {
  const f = memoryFixture()
  try {
    const { db } = f
    let n = 0
    const add = (projectId: string, content: string, habit: WorkHabit = 'small_commits') => {
      n++
      const threadId = 't' + n
      db.prepare(
        'INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES(?,?,?,1,1)'
      ).run(threadId, projectId, threadId)
      db.prepare(
        "INSERT INTO messages(id,thread_id,sender_type,content,status,created_at) VALUES (?,?,'user',?,'done',?)"
      ).run('u' + n, threadId, content, n)
      db.prepare(
        "INSERT INTO messages(id,thread_id,sender_type,sender_agent_id,content,status,created_at) VALUES (?,?,'agent','global','','streaming',?)"
      ).run('r' + n, threadId, n)
      observeUser(db, { projectId, threadId, agentId: 'global', sourceMessageId: 'r' + n }, habit)
    }
    add('a', '@Global Prefer small commits')
    add('a', '<mention>@Global</mention> Prefer small commits!')
    add('a', 'Keep changes in separate commits')
    expect(workHabits(db, 100)[0]).toMatchObject({ observations: 2, visibility: 'woo' })
    expect(teamProfile(db, 'a', 'global', 100)).toBeNull()
    add('a', 'Please use atomic commits')
    expect(teamProfile(db, 'a', 'global', 100)).toContain('independently reviewable')
    expect(teamProfile(db, 'b', 'global', 100)).toBeNull()
    expect(globalHabitLines(db, 100)).toEqual([])
    add('b', '<mention>@Global</mention> PREFER SMALL COMMITS!')
    expect(workHabits(db, 100)[0]).toMatchObject({
      projects: 1,
      projectId: 'a',
      observations: 3,
      lastConfirmedAt: 4
    })
    expect(teamProfile(db, 'b', 'global', 100)).toBeNull()
    add('b', 'I prefer small commits for reviews')
    expect(globalHabitLines(db, 100)).toHaveLength(1)
    expect(teamProfile(db, 'b', 'global', 100)).toContain('independently reviewable')
    db.exec("UPDATE threads SET status='archived' WHERE id='t6'")
    expect(teamProfile(db, 'b', 'global', 100)).toBeNull()
    db.exec("UPDATE threads SET status=(SELECT status FROM threads WHERE id='t1') WHERE id='t6'")
    expect(teamProfile(db, 'b', 'global', 100)).toContain('independently reviewable')
    db.exec("UPDATE messages SET content='Changed' WHERE id='u6'")
    expect(teamProfile(db, 'b', 'global', 100)).toBeNull()
    add('b', 'Keep it short', 'brief_updates')
    add('a', 'I prefer detailed updates', 'detailed_updates')
    expect(
      workHabits(db, 100)
        .filter((h) => h.habit.endsWith('updates'))
        .every((h) => h.confidence < 0.5)
    ).toBe(true)
    expect(workHabits(db, 91 * 86400000)).toEqual([])
  } finally {
    f.database.close()
  }
})
