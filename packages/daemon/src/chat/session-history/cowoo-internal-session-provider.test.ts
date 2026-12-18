import { expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { CowooInternalSessionProvider } from './cowoo-internal-session-provider.js'

it('pages visible turns in insertion order without decoding unrelated tool data', () => {
  const database = new CowooDatabase(':memory:')
  const { db } = database
  try {
    db.exec(`
      INSERT INTO projects (id,name,repos_json,default_workspace_mode,created_at,updated_at)
        VALUES ('p','Demo','[]','local',1,1);
      INSERT INTO threads (id,project_id,title,workspace_mode,worktrees_json,status,created_at,updated_at)
        VALUES ('t','p','Demo','local','[]','idle',1,1);
    `)
    const insert =
      db.prepare(`INSERT INTO messages (id,thread_id,sender_type,content,created_at,steps_json)
      VALUES (?, 't', 'user', ?, 10, 'malformed')`)
    for (let i = 0; i < 12; i++) insert.run(String(i), String(i))
    db.exec(
      "UPDATE messages SET content = ' ' WHERE id = '1'; UPDATE messages SET status = 'error' WHERE id = '2'"
    )
    const provider = new CowooInternalSessionProvider(db)
    const page = provider.readTranscript('t', { limit: 3, beforeTurn: 7 })
    expect(page?.turns.map((t) => t.content)).toEqual(['6', '7', '8'])
    expect(page).toMatchObject({
      totalTurns: 10,
      oldestTurnIndex: 4,
      hasMoreOlder: true,
      revision: '1:11',
      summary: { preview: '11' }
    })
    expect(provider.readTranscript('t', { beforeTurn: 0 })?.turns).toEqual([])
    expect(provider.listSummaries()[0]?.turnCount).toBe(11)
  } finally {
    database.close()
  }
})
