export const ARTIFACT_SELECT_SQL = `
  SELECT id, thread_id AS threadId, project_id AS projectId, logical_path AS logicalPath,
    category, status, size_bytes AS sizeBytes, mtime_ms AS mtimeMs, content_hash AS contentHash, dismissed,
    created_by_kind AS createdByKind, created_by_agent_id AS createdByAgentId,
    created_at AS createdAt, created_turn_id AS createdTurnId, created_message_id AS createdMessageId,
    updated_by_kind AS updatedByKind, updated_by_agent_id AS updatedByAgentId,
    updated_at AS updatedAt, latest_turn_id AS latestTurnId, latest_message_id AS latestMessageId
  FROM thread_artifacts`

// Legacy shared-workspace scans could create direct-chat rows without an owning turn.
export const DIRECT_OWNERSHIP_SQL = `(? IS NULL OR EXISTS (
    SELECT 1 FROM thread_artifact_events e
    WHERE e.artifact_id = thread_artifacts.id AND e.author_kind = 'agent'
      AND e.agent_id = ? AND e.turn_id IS NOT NULL
  ))`

export const ARTIFACT_UPSERT_SQL = `
  INSERT INTO thread_artifacts (
    id, thread_id, project_id, logical_path, category, status, size_bytes, mtime_ms, content_hash,
    created_by_kind, created_by_agent_id, created_at, created_turn_id, created_message_id,
    updated_by_kind, updated_by_agent_id, updated_at, latest_turn_id, latest_message_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(thread_id, logical_path) DO UPDATE SET
    category=excluded.category,
    status=CASE
      WHEN thread_artifacts.status = 'added'
        AND thread_artifacts.latest_turn_id IS NOT NULL
        AND thread_artifacts.latest_turn_id = excluded.latest_turn_id
        AND excluded.status != 'deleted'
      THEN 'added'
      ELSE excluded.status
    END,
    size_bytes=excluded.size_bytes,
    mtime_ms=excluded.mtime_ms, content_hash=excluded.content_hash,
    updated_by_kind=excluded.updated_by_kind, updated_by_agent_id=excluded.updated_by_agent_id,
    updated_at=excluded.updated_at, latest_turn_id=excluded.latest_turn_id,
    latest_message_id=excluded.latest_message_id, dismissed=0
  RETURNING id`

export const ARTIFACT_EVENT_UPSERT_SQL = `
  INSERT INTO thread_artifact_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    action=CASE
      WHEN thread_artifact_events.action = 'added' AND excluded.action != 'deleted'
      THEN 'added'
      ELSE excluded.action
    END,
    occurred_at=excluded.occurred_at`
