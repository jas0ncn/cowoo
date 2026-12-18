import type { CliCommandSpec } from '../cli-types.js'
import { flagStr, requireStr } from './command-arg-helpers.js'

export const BROWSER_COMMANDS: readonly CliCommandSpec[] = [
  {
    domain: 'browser',
    verb: 'tabs',
    capabilityId: 'browser.tabs',
    summary: 'List open tabs in Cowoo embedded browser.',
    usage: 'cowoo browser tabs [--json]',
    buildRequest: () => ({ method: 'GET', path: '/api/browser/tabs' })
  },
  {
    domain: 'browser',
    verb: 'open',
    capabilityId: 'browser.open',
    summary: 'Navigate to an http/https URL in Cowoo embedded browser.',
    usage: 'cowoo browser open <url> [--tab <id>]',
    flags: { tab: { type: 'string', description: 'Optional existing tab ID.' } },
    buildRequest: (ctx) => ({
      method: 'POST',
      path: '/api/browser/open',
      body: {
        url: requireStr(ctx.positionals[0], '<url>'),
        ...(flagStr(ctx, 'tab') ? { tabId: flagStr(ctx, 'tab') } : {})
      }
    })
  },
  {
    domain: 'browser',
    verb: 'read',
    capabilityId: 'browser.read',
    summary: 'Read the active embedded browser page summary and selectors.',
    usage: 'cowoo browser read [--tab <id>]',
    flags: { tab: { type: 'string', description: 'Optional tab ID.' } },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: '/api/browser/page',
      query: { tabId: flagStr(ctx, 'tab') }
    })
  },
  {
    domain: 'browser',
    verb: 'click',
    capabilityId: 'browser.click',
    summary: 'Click a CSS selector in Cowoo embedded browser.',
    usage: 'cowoo browser click <selector> [--tab <id>]',
    flags: { tab: { type: 'string', description: 'Optional tab ID.' } },
    buildRequest: (ctx) => ({
      method: 'POST',
      path: '/api/browser/click',
      body: {
        selector: requireStr(ctx.positionals[0], '<selector>'),
        ...(flagStr(ctx, 'tab') ? { tabId: flagStr(ctx, 'tab') } : {})
      }
    })
  },
  {
    domain: 'browser',
    verb: 'fill',
    capabilityId: 'browser.fill',
    summary: 'Fill text into an input selector in Cowoo embedded browser.',
    usage: 'cowoo browser fill <selector> <value> [--tab <id>]',
    flags: { tab: { type: 'string', description: 'Optional tab ID.' } },
    buildRequest: (ctx) => ({
      method: 'POST',
      path: '/api/browser/fill',
      body: {
        selector: requireStr(ctx.positionals[0], '<selector>'),
        value: requireStr(ctx.positionals[1], '<value>'),
        ...(flagStr(ctx, 'tab') ? { tabId: flagStr(ctx, 'tab') } : {})
      }
    })
  },
  {
    domain: 'browser',
    verb: 'screenshot',
    capabilityId: 'browser.screenshot',
    summary: 'Capture a screenshot PNG of the embedded browser viewport.',
    usage: 'cowoo browser screenshot [--tab <id>] [--format mcp]',
    flags: {
      tab: { type: 'string', description: 'Optional tab ID.' },
      format: { type: 'string', description: 'Optional response format (mcp).' }
    },
    buildRequest: (ctx) => ({
      method: 'POST',
      path: '/api/browser/screenshot',
      query: { tabId: flagStr(ctx, 'tab'), format: flagStr(ctx, 'format') }
    })
  },
  {
    domain: 'browser',
    verb: 'console',
    capabilityId: 'browser.console',
    summary: 'Read console logs from the embedded browser.',
    usage: 'cowoo browser console [--tab <id>]',
    flags: { tab: { type: 'string', description: 'Optional tab ID.' } },
    buildRequest: (ctx) => ({
      method: 'GET',
      path: '/api/browser/console-logs',
      query: { tabId: flagStr(ctx, 'tab') }
    })
  }
]
