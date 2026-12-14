import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import type { InboundDispatchBatch } from './connector-forward-buffer.js'
import { authorizeInboundSender, parseConnectorSlashCommand } from './connector-inbound-helpers.js'
import { sendConnectorReplyNotice } from './connector-inbound-interactions.js'
import type { createInboundTurnDispatcher } from './connector-inbound-turn-dispatch.js'
import { resolveDirectMessageRoute } from './connector-message-routing.js'
import type { ConnectorBotRecord } from './connector-repository.js'

export async function dispatchDirectMessage(
  deps: Pick<
    ConnectorInboundRouterDeps,
    | 'chiefDirect'
    | 'repository'
    | 'connectorRepo'
    | 'broadcast'
    | 'getAdapter'
    | 'getBotCredentials'
  > & {
    readonly bot: ConnectorBotRecord
    readonly batch: InboundDispatchBatch
    readonly handleOwnerDmCommand: () => Promise<boolean>
    readonly routeToThread: ReturnType<typeof createInboundTurnDispatcher>
  }
): Promise<void> {
  const { bot, batch, connectorRepo, broadcast, repository } = deps
  const msg = batch.primaryMessage
  const chiefDirect = bot.scope === 'global' ? deps.chiefDirect : undefined
  const chiefOwner = chiefDirect?.matchSender(bot, msg)
  if (
    !authorizeInboundSender({
      connectorRepo,
      broadcast,
      msg,
      preserveOpenId: chiefOwner?.idType === 'open_id'
    })
  )
    return
  if (await deps.handleOwnerDmCommand()) return

  if (chiefDirect) {
    const slash = parseConnectorSlashCommand(msg.text)
    if (
      chiefOwner &&
      (slash?.command === 'allow' ||
        slash?.command === 'allow-session' ||
        slash?.command === 'deny' ||
        slash?.command === 'dismiss')
    ) {
      await sendConnectorReplyNotice(
        deps,
        bot,
        msg,
        'Use Cowoo Desktop to respond to Chief approvals and questions.'
      )
    } else {
      await chiefDirect.receive(bot, batch)
    }
    return
  }

  const dm = resolveDirectMessageRoute({ repository, connectorRepo, bot, provider: msg.provider })
  if (!dm.ok) {
    if (dm.notice) await sendConnectorReplyNotice(deps, bot, msg, dm.notice)
    return
  }
  await deps.routeToThread(bot, batch, dm.projectId, dm.thread, null, false, dm.agent)
}
