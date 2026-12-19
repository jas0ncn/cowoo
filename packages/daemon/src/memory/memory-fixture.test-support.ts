import { CowooDatabase } from '../db/cowoo-database.js'
import { MemoryStore } from './memory-store.js'
import { localOwner } from './memory-reader.js'

export function memoryFixture(changed?: () => void) {
  const database = new CowooDatabase(':memory:')
  const db = database.db
  db.exec(`INSERT INTO projects(id,name,repos_json,created_at,updated_at) VALUES
 ('a','A','[]',1,1),('b','B','[]',1,1);
 INSERT INTO agents(id,scope,project_id,name,engine,transport,created_at,updated_at) VALUES
 ('global','global',NULL,'Global','codex','codex-app-server',1,1),
 ('local','project','a','Local','codex','codex-app-server',1,1);
 INSERT INTO project_global_agents VALUES ('a','global',1),('b','global',1);`)
  let now = 100
  return {
    database,
    db,
    store: new MemoryStore(db, () => now, changed),
    at: (n: number) => {
      now = n
    },
    desktop: { role: 'desktop', subject: localOwner } as const,
    woo: { role: 'woo' } as const,
    a: { role: 'agent', agentId: 'global', projectId: 'a' } as const,
    b: { role: 'agent', agentId: 'global', projectId: 'b' } as const,
    local: { role: 'agent', agentId: 'local', projectId: 'a' } as const
  }
}
