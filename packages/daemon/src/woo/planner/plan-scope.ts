// Apply before limiting a background review so archived tasks cannot starve live ones.
export const activePlanScope = `(json_extract(data,'$.projectId') IS NULL OR EXISTS (
      SELECT 1 FROM projects WHERE id=json_extract(woo_plans.data,'$.projectId') AND archived_at IS NULL))
    AND (json_extract(data,'$.threadId') IS NULL OR EXISTS (
      SELECT 1 FROM threads t WHERE t.id=json_extract(woo_plans.data,'$.threadId')
      AND t.project_id=json_extract(woo_plans.data,'$.projectId') AND t.hidden=0 AND t.direct_agent_id IS NULL
      AND t.archived_at IS NULL AND t.status<>'archived'
      AND NOT EXISTS(SELECT 1 FROM connector_native_sessions n WHERE n.thread_id=t.id)))`

export const audiblePlan = "status='active' AND json_extract(data,'$.notifyPolicy')<>'silent'"
