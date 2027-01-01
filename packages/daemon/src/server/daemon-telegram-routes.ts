import {
  TelegramCreateBotInputSchema,
  TelegramDecisionInputSchema,
  TelegramStartBindingInputSchema,
  TelegramStartPairingInputSchema,
  TelegramUpdateBindingBotInputSchema,
  TelegramUpdateBindingInputSchema,
  TelegramUpdateBotInputSchema
} from '@cowoo/shared'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { TelegramConnectorManager } from '../connectors/telegram/telegram-connector-manager.js'
import { TelegramConnectorError, telegramError } from '../connectors/telegram/telegram-issues.js'
import { readJsonBody } from './daemon-route-helpers.js'

function manage(run: (context: Context) => Response | Promise<Response>) {
  return async (context: Context): Promise<Response> => {
    if (context.get('principal')?.kind !== 'master') {
      return context.json(
        { error: { code: 'forbidden', message: 'Manage Telegram from Cowoo Desktop.' } },
        403
      )
    }
    try {
      return await run(context)
    } catch (error) {
      if (error instanceof TelegramConnectorError)
        return context.json({ error: error.issue }, error.status)
      return context.json(
        {
          error: {
            code: 'connection_failed',
            message: 'Cowoo could not complete the Telegram operation.'
          }
        },
        502
      )
    }
  }
}

async function parseInput<T>(context: Context, schema: z.ZodType<T>): Promise<T> {
  const body = await readJsonBody(context)
  const parsed = body.ok ? schema.safeParse(body.data) : null
  if (!parsed?.success)
    throw telegramError('invalid_request', 'The Telegram request data is invalid.', 400)
  return parsed.data
}

export function registerTelegramConnectorRoutes(
  app: Hono,
  manager: TelegramConnectorManager
): void {
  const base = '/api/connectors/telegram'
  const overview = (context: Context, status: 200 | 201 = 200) =>
    context.json({ overview: manager.overview() }, status)

  app.get(
    base,
    manage((context) => overview(context))
  )
  app.post(
    `${base}/bots`,
    manage(async (context) => {
      await manager.registry.create(await parseInput(context, TelegramCreateBotInputSchema))
      return overview(context, 201)
    })
  )
  app.patch(
    `${base}/bots/:botId`,
    manage(async (context) => {
      await manager.registry.update(
        context.req.param('botId')!,
        await parseInput(context, TelegramUpdateBotInputSchema)
      )
      return overview(context)
    })
  )
  app.delete(
    `${base}/bots/:botId`,
    manage((context) => {
      manager.registry.delete(context.req.param('botId')!)
      return overview(context)
    })
  )
  app.post(
    `${base}/bots/:botId/switch-to-polling`,
    manage(async (context) => {
      await manager.registry.switchToPolling(context.req.param('botId')!)
      return overview(context)
    })
  )

  app.post(
    `${base}/pairings`,
    manage(async (context) => {
      const input = await parseInput(context, TelegramStartPairingInputSchema)
      const pairing = manager.pairing.startPairing(input.botId)
      return context.json({ ...pairing, overview: manager.overview() }, 201)
    })
  )
  app.post(
    `${base}/pairings/:pairingId/confirm`,
    manage((context) => {
      manager.pairing.confirmPairing(context.req.param('pairingId')!)
      return overview(context)
    })
  )
  app.delete(
    `${base}/pairings/:pairingId`,
    manage((context) => {
      manager.pairing.cancelPairing(context.req.param('pairingId')!)
      return overview(context)
    })
  )
  app.delete(
    `${base}/owner`,
    manage((context) => {
      manager.pairing.revokeOwner()
      return overview(context)
    })
  )

  app.post(
    `${base}/binding-requests`,
    manage(async (context) => {
      const request = manager.controls.startBinding(
        await parseInput(context, TelegramStartBindingInputSchema)
      )
      return context.json({ ...request, overview: manager.overview() }, 201)
    })
  )
  app.delete(
    `${base}/binding-requests/:requestId`,
    manage((context) => {
      manager.controls.cancelBinding(context.req.param('requestId')!)
      return overview(context)
    })
  )
  app.patch(
    `${base}/bindings/:bindingId`,
    manage(async (context) => {
      manager.controls.updateBinding(
        context.req.param('bindingId')!,
        await parseInput(context, TelegramUpdateBindingInputSchema)
      )
      return overview(context)
    })
  )
  app.delete(
    `${base}/bindings/:bindingId`,
    manage((context) => {
      const revision = Number(context.req.query('expectedRevision'))
      if (!Number.isSafeInteger(revision) || revision < 1)
        throw telegramError('invalid_request', 'Supply the current binding revision.', 400)
      manager.controls.deleteBinding(context.req.param('bindingId')!, revision)
      return overview(context)
    })
  )
  app.put(
    `${base}/bindings/:bindingId/bots/:botId`,
    manage(async (context) => {
      await manager.controls.updateGroupBot(
        context.req.param('bindingId')!,
        context.req.param('botId')!,
        await parseInput(context, TelegramUpdateBindingBotInputSchema)
      )
      return overview(context)
    })
  )

  app.post(
    `${base}/join-requests/:requestId/decision`,
    manage(async (context) => {
      const { decision } = await parseInput(context, TelegramDecisionInputSchema)
      manager.controls.decideJoin(context.req.param('requestId')!, decision === 'approve')
      return overview(context)
    })
  )
  app.delete(
    `${base}/bindings/:bindingId/grants/:userId`,
    manage((context) => {
      manager.controls.revokeGrant(context.req.param('bindingId')!, context.req.param('userId')!)
      return overview(context)
    })
  )
  app.post(
    `${base}/full-access-requests/:requestId/decision`,
    manage(async (context) => {
      const { decision } = await parseInput(context, TelegramDecisionInputSchema)
      manager.router.decideFullAccess(context.req.param('requestId')!, decision === 'approve')
      return overview(context)
    })
  )
  app.get(
    `${base}/deliveries`,
    manage((context) => {
      const threadId = context.req.query('threadId')
      if (!threadId) throw telegramError('invalid_request', 'Supply a Cowoo thread ID.', 400)
      return context.json({ deliveries: manager.outbox.list(threadId) })
    })
  )
}
