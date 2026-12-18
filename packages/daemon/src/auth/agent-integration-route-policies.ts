import type { AgentRoutePolicy } from './agent-route-policy-types.js'

export const AGENT_INTEGRATION_ROUTE_POLICIES: Readonly<Record<string, AgentRoutePolicy>> = {
  'GET /api/threads/:threadId/attachments': {
    capabilityId: 'attachment.list',
    scope: 'thread',
    effect: 'read',
    visibleWhen: (ctx) => ctx.hasAttachments
  },
  'GET /api/threads/:threadId/attachments/:attachmentId/lines': {
    capabilityId: 'attachment.read',
    scope: 'thread',
    effect: 'read',
    visibleWhen: (ctx) => ctx.hasAttachments
  },
  'GET /api/threads/:threadId/attachments/:attachmentId/search': {
    capabilityId: 'attachment.search',
    scope: 'thread',
    effect: 'read',
    visibleWhen: (ctx) => ctx.hasAttachments
  },
  'GET /api/threads/:threadId/session-context': {
    capabilityId: 'session.read',
    scope: 'thread',
    effect: 'read',
    disallowHidden: true,
    visibleWhen: (ctx) => ctx.hasAuthorizedSessions
  },
  'GET /api/threads/:threadId/session-context/search': {
    capabilityId: 'session.search',
    scope: 'thread',
    effect: 'read',
    disallowHidden: true,
    visibleWhen: (ctx) => ctx.hasAuthorizedSessions
  },
  'GET /api/automations': { capabilityId: 'automation.list', scope: 'none', effect: 'read' },
  'POST /api/automations': {
    capabilityId: 'automation.create',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'PATCH /api/automations/:automationId': {
    capabilityId: 'automation.update',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'DELETE /api/automations/:automationId': {
    capabilityId: 'automation.delete',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'POST /api/automations/:automationId/run': {
    capabilityId: 'automation.run',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    approval: 'in_ask_mode'
  },
  'GET /api/connectors': { capabilityId: 'connector.list', scope: 'none', effect: 'read' },
  'GET /api/connectors/:provider/setup-guide': {
    capabilityId: 'connector.guide',
    scope: 'none',
    effect: 'read'
  },
  'POST /api/connectors/:provider/auth-sessions': {
    capabilityId: 'connector.configure_bot',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    disallowRemoteOrigin: true,
    requireHumanTriggered: true,
    approval: 'always'
  },
  'POST /api/connectors/:provider/pairing': {
    capabilityId: 'connector.pair',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    disallowRemoteOrigin: true,
    requireHumanTriggered: true,
    approval: 'always'
  },
  'POST /api/connectors/:provider/projects/:projectId/connect': {
    capabilityId: 'connector.connect_project',
    scope: 'project',
    effect: 'mutate',
    requireManager: true,
    disallowCollaborator: true,
    requireHumanTriggered: true,
    approval: 'always'
  },
  'POST /api/connectors/:provider/threads/:threadId/connect': {
    capabilityId: 'connector.connect_thread',
    scope: 'thread',
    effect: 'mutate',
    disallowDirect: true,
    disallowCollaborator: true,
    requireHumanTriggered: true,
    approval: 'always'
  },
  'PATCH /api/connectors/bindings/:bindingId': {
    capabilityId: 'connector.manage_binding',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    requireHumanTriggered: true,
    approval: 'always'
  },
  'DELETE /api/connectors/bindings/:bindingId': {
    capabilityId: 'connector.disconnect_binding',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    disallowRemoteOrigin: true,
    requireHumanTriggered: true,
    approval: 'always'
  },
  'GET /api/threads/:threadId/channel-history': {
    capabilityId: 'channel.history',
    scope: 'thread',
    effect: 'read',
    requireNativeGroupBot: true
  },
  'GET /api/threads/:threadId/channel-history/messages/:messageId': {
    capabilityId: 'channel.message',
    scope: 'thread',
    effect: 'read',
    requireNativeGroupBot: true
  },
  'GET /api/threads/:threadId/channel-history/search': {
    capabilityId: 'channel.search',
    scope: 'thread',
    effect: 'read',
    requireNativeGroupBot: true
  },
  'GET /api/browser/tabs': {
    capabilityId: 'browser.tabs',
    scope: 'none',
    effect: 'read',
    disallowCollaborator: true,
    requireBrowserEnabled: true
  },
  'POST /api/browser/open': {
    capabilityId: 'browser.open',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    requireBrowserEnabled: true
  },
  'GET /api/browser/page': {
    capabilityId: 'browser.read',
    scope: 'none',
    effect: 'read',
    disallowCollaborator: true,
    requireBrowserEnabled: true
  },
  'POST /api/browser/click': {
    capabilityId: 'browser.click',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    requireBrowserEnabled: true,
    approval: 'in_ask_mode'
  },
  'POST /api/browser/fill': {
    capabilityId: 'browser.fill',
    scope: 'none',
    effect: 'mutate',
    disallowCollaborator: true,
    requireBrowserEnabled: true,
    approval: 'in_ask_mode'
  },
  'POST /api/browser/screenshot': {
    capabilityId: 'browser.screenshot',
    scope: 'none',
    effect: 'read',
    disallowCollaborator: true,
    requireBrowserEnabled: true
  },
  'GET /api/browser/console-logs': {
    capabilityId: 'browser.console',
    scope: 'none',
    effect: 'read',
    disallowCollaborator: true,
    requireBrowserEnabled: true
  }
}
