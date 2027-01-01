import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { TelegramGroupStore } from '../connectors/telegram/telegram-group-store.js'
import { migrateTelegramBindingPositions } from './migrate-telegram-binding-positions.js'
import { migrateTelegramBindingPrompts } from './migrate-telegram-binding-prompts.js'

it('preserves legacy routes and grants and scopes an exact position independently of the default', () => {
  using db = new DatabaseSync(':memory:')
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE projects (id TEXT PRIMARY KEY);
    INSERT INTO projects VALUES ('legacy-project'), ('new-project');
    CREATE TABLE agents (id TEXT PRIMARY KEY);
    CREATE TABLE telegram_bots (id TEXT PRIMARY KEY);
    INSERT INTO telegram_bots VALUES ('woo');
    CREATE TABLE telegram_bindings (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL UNIQUE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, owner_revision INTEGER NOT NULL, bound_at INTEGER NOT NULL,
      fallback_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL, chat_json TEXT NOT NULL, issue_json TEXT
    );
    INSERT INTO telegram_bindings VALUES (
      'legacy', '-100456', 'legacy-project', 2, 3, 1000, NULL,
      '{"id":"-100456","type":"supergroup","is_forum":true}', NULL
    );
    CREATE TABLE telegram_binding_bots (
      binding_id TEXT REFERENCES telegram_bindings(id) ON DELETE CASCADE,
      bot_id TEXT, enabled INTEGER, membership TEXT, generation INTEGER
    );
    INSERT INTO telegram_binding_bots VALUES ('legacy', 'woo', 1, 'member', 4);
    CREATE TABLE telegram_join_requests (
      id TEXT PRIMARY KEY, binding_id TEXT REFERENCES telegram_bindings(id) ON DELETE CASCADE
    );
    INSERT INTO telegram_join_requests VALUES ('old-approval', 'legacy');
    CREATE TABLE telegram_grants (
      binding_id TEXT REFERENCES telegram_bindings(id) ON DELETE CASCADE, user_id TEXT, grant_id TEXT
    );
    INSERT INTO telegram_grants VALUES ('legacy', 'owner-collaborator', 'original-grant');
  `)

  migrateTelegramBindingPositions(db)
  migrateTelegramBindingPositions(db)
  migrateTelegramBindingPrompts(db)

  const groups = new TelegramGroupStore(db)
  const legacy = groups.forPosition('-100456', 'general')!
  expect(legacy).toMatchObject({ id: 'legacy', positionKey: '', revision: 2, ownerRevision: 3 })
  expect(groups.configuredBot(legacy.id, 'woo')).toMatchObject({ enabled: true, generation: 4 })
  expect(groups.access.grantId(legacy.id, 'owner-collaborator')).toBe('original-grant')
  expect(db.prepare('SELECT id FROM telegram_join_requests').all()).toEqual([
    { id: 'old-approval' }
  ])
  const prompt = {
    chatId: legacy.chat.id,
    positionKey: 'general',
    botId: 'woo',
    botGeneration: 4,
    ownerRevision: 3
  }
  groups.bindingPrompts.save(prompt, '54', 1100)
  migrateTelegramBindingPrompts(db)
  expect(groups.bindingPrompts.get(prompt)).toEqual({ messageId: '54', sentAt: 1100 })
  groups.insert({ ...legacy, id: 'general', projectId: 'new-project', positionKey: 'general' })
  expect(groups.bindingPrompts.get(prompt)).toBeUndefined()
  expect(groups.forPosition('-100456', 'general')?.id).toBe('general')
  expect(groups.access.grantId('general', 'owner-collaborator')).toBeNull()
  expect(groups.forPosition('-100456', 'topic:42')?.id).toBe('legacy')

  groups.delete('general')
  expect(groups.forPosition('-100456', 'general')).toBeNull()
  expect(groups.forPosition('-100456', 'topic:42')?.id).toBe('legacy')
  expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})
