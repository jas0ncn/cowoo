export const HTML_PREVIEW_CSP =
  [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' https: blob:",
    "style-src 'unsafe-inline' https: data: blob:",
    'img-src https: data: blob:',
    'font-src https: data: blob:',
    'media-src https: data: blob:',
    'connect-src data: blob:',
    "form-action 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'"
  ].join('; ') + ';'

export type HtmlPreviewSandboxReason = 'print' | 'popup' | 'resource'

export type HtmlPreviewBridgeMessage =
  | { readonly type: 'link'; readonly href: string; readonly shiftKey: boolean }
  | { readonly type: 'sandbox-limited'; readonly reason: HtmlPreviewSandboxReason }

const MAX_BRIDGE_HREF_LENGTH = 4096
const HTML_COMMENT_RE = /^<!--[\s\S]*?-->/
const WHITESPACE_RE = /^\s+/
const DOCTYPE_RE = /^<!doctype\b[^>]*>/i
const HTML_OPEN_RE = /^<html\b[^>]*>/i
const HEAD_OPEN_RE = /^<head\b[^>]*>/i

function skipCommentsAndSpace(html: string, start: number): number {
  let index = start
  while (index < html.length) {
    const rest = html.slice(index)
    const ws = rest.match(WHITESPACE_RE)
    if (ws) {
      index += ws[0].length
      continue
    }
    const comment = rest.match(HTML_COMMENT_RE)
    if (comment) {
      index += comment[0].length
      continue
    }
    break
  }
  return index
}

function buildBridgeScript(channelToken: string): string {
  const encodedToken = JSON.stringify(channelToken).replaceAll('<', '\\u003c')
  return [
    '<script>',
    '(function(){',
    `var TOKEN=${encodedToken};`,
    'var seen=Object.create(null);',
    'function post(msg){try{parent.postMessage(msg,"*");}catch(_){}}',
    'function notify(reason){if(seen[reason])return;seen[reason]=true;post({type:"cowoo-html-preview:sandbox-limited",token:TOKEN,reason:reason});}',
    'function postLink(href,shiftKey){if(typeof href!=="string"||!href)return;post({type:"cowoo-html-preview:link",token:TOKEN,href:href,shiftKey:Boolean(shiftKey)});}',
    'document.addEventListener("click",function(e){var t=e.target;if(!t||typeof t.closest!=="function")return;var a=t.closest("a[href]");if(!a)return;var href=a.getAttribute("href");if(!href||href.charAt(0)==="#")return;e.preventDefault();if(e.isTrusted)postLink(href,e.shiftKey);},true);',
    'try{window.print=function(){notify("print");};}catch(_){}',
    'try{window.open=function(url){var active=!navigator.userActivation||navigator.userActivation.isActive;if(active&&typeof url==="string"&&/^https?:\\/\\//i.test(url))postLink(url,false);else notify("popup");return null;};}catch(_){}',
    'window.addEventListener("error",function(e){var el=e.target;if(!el||el===window||!el.tagName)return;var tag=el.tagName.toUpperCase();if(tag!=="IMG"&&tag!=="SCRIPT"&&tag!=="LINK")return;var attr=tag==="LINK"?el.getAttribute("href"):el.getAttribute("src");if(!attr)return;if(/^file:/i.test(attr)||!/^(?:https?:|data:|blob:|mailto:|tel:|#)/i.test(attr))notify("resource");},true);',
    'window.addEventListener("securitypolicyviolation",function(){notify("resource");});',
    '})();',
    '</script>'
  ].join('')
}

export function prepareHtmlPreviewDocument(rawHtml: string, channelToken: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">`
  const injection = `${cspMeta}${buildBridgeScript(channelToken)}`

  let pos = skipCommentsAndSpace(rawHtml, 0)
  let doctypeEnd: number | null = null
  let htmlEnd: number | null = null

  const doctypeMatch = rawHtml.slice(pos).match(DOCTYPE_RE)
  if (doctypeMatch) {
    doctypeEnd = pos + doctypeMatch[0].length
    pos = skipCommentsAndSpace(rawHtml, doctypeEnd)
  }

  const htmlMatch = rawHtml.slice(pos).match(HTML_OPEN_RE)
  if (htmlMatch) {
    htmlEnd = pos + htmlMatch[0].length
    pos = skipCommentsAndSpace(rawHtml, htmlEnd)
  }

  const headMatch = rawHtml.slice(pos).match(HEAD_OPEN_RE)
  if (headMatch) {
    const headEnd = pos + headMatch[0].length
    return `${rawHtml.slice(0, headEnd)}${injection}${rawHtml.slice(headEnd)}`
  }

  if (htmlEnd !== null) {
    return `${rawHtml.slice(0, htmlEnd)}<head>${injection}</head>${rawHtml.slice(htmlEnd)}`
  }

  if (doctypeEnd !== null) {
    return `${rawHtml.slice(0, doctypeEnd)}<head>${injection}</head>${rawHtml.slice(doctypeEnd)}`
  }

  return `<head>${injection}</head>${rawHtml}`
}

export function parseHtmlPreviewMessage(
  data: unknown,
  expectedToken: string
): HtmlPreviewBridgeMessage | null {
  if (!expectedToken || !data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (record.token !== expectedToken) return null

  if (record.type === 'cowoo-html-preview:link') {
    if (
      typeof record.href !== 'string' ||
      record.href.length === 0 ||
      record.href.length > MAX_BRIDGE_HREF_LENGTH
    ) {
      return null
    }
    return { type: 'link', href: record.href, shiftKey: record.shiftKey === true }
  }

  if (record.type === 'cowoo-html-preview:sandbox-limited') {
    if (record.reason === 'print' || record.reason === 'popup' || record.reason === 'resource') {
      return { type: 'sandbox-limited', reason: record.reason }
    }
  }

  return null
}
