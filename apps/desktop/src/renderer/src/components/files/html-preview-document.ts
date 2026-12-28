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
  | {
      readonly type: 'element-picked'
      readonly selector: string
      readonly tagName: string
      readonly textSnippet: string
      readonly bboxNorm?: { x: number; y: number; w: number; h: number }
    }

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
    'var seen=Object.create(null);var pickMode=false;var box=null;var badge=null;',
    'function post(msg){try{parent.postMessage(msg,"*");}catch(_){}}',
    'function notify(reason){if(seen[reason])return;seen[reason]=true;post({type:"cowoo-html-preview:sandbox-limited",token:TOKEN,reason:reason});}',
    'function postLink(href,shiftKey){if(typeof href!=="string"||!href)return;post({type:"cowoo-html-preview:link",token:TOKEN,href:href,shiftKey:Boolean(shiftKey)});}',
    'function ensureOverlay(){if(box)return;box=document.createElement("div");box.setAttribute("data-cowoo-pick-overlay","1");box.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #2563eb;background:rgba(37,99,235,0.12);border-radius:3px;display:none;";badge=document.createElement("div");badge.style.cssText="position:absolute;top:-20px;left:-2px;background:#2563eb;color:#fff;font:600 10px/1.4 ui-monospace,monospace;padding:1px 5px;border-radius:3px;white-space:nowrap;";box.appendChild(badge);document.documentElement.appendChild(box);}',
    'function hideOverlay(){if(box)box.style.display="none";}',
    'function cssSelector(el){if(!el||el.nodeType!==1)return "";var parts=[];var cur=el;while(cur&&cur.nodeType===1&&parts.length<5){var s=cur.tagName.toLowerCase();if(cur.id){s+="#"+cur.id.replace(/[^a-zA-Z0-9_-]/g,"");parts.unshift(s);break;}if(cur.classList&&cur.classList.length){var cls=Array.prototype.slice.call(cur.classList,0,2).map(function(c){return "."+c.replace(/[^a-zA-Z0-9_-]/g,"");}).join("");s+=cls;}parts.unshift(s);cur=cur.parentElement;if(cur===document.body)break;}return parts.join(" > ");}',
    'function showOverlay(el,label){ensureOverlay();var r=el.getBoundingClientRect();box.style.display="block";box.style.left=r.left+"px";box.style.top=r.top+"px";box.style.width=r.width+"px";box.style.height=r.height+"px";badge.textContent=label.slice(0,48);}',
    'window.addEventListener("message",function(e){var d=e.data;if(!d||typeof d!=="object"||d.token!==TOKEN)return;if(d.type==="cowoo-html-preview:set-pick-mode"){pickMode=Boolean(d.enabled);if(!pickMode)hideOverlay();}else if(d.type==="cowoo-html-preview:highlight-element"&&typeof d.selector==="string"){try{var target=document.querySelector(d.selector);if(target){target.scrollIntoView({block:"center",inline:"nearest"});showOverlay(target,d.selector);box.setAttribute("data-cowoo-highlighted",d.selector);}}catch(_){}}});',
    'document.addEventListener("mousemove",function(e){if(!pickMode)return;var t=e.target;if(!t||t.nodeType!==1||t.closest&&t.closest("[data-cowoo-pick-overlay]"))return;showOverlay(t,cssSelector(t));},true);',
    'document.addEventListener("click",function(e){var t=e.target;if(!t||typeof t.closest!=="function")return;if(pickMode){e.preventDefault();e.stopPropagation();var r=t.getBoundingClientRect();var vw=Math.max(1,window.innerWidth);var vh=Math.max(1,window.innerHeight);post({type:"cowoo-html-preview:element-picked",token:TOKEN,selector:cssSelector(t),tagName:(t.tagName||"").toLowerCase(),textSnippet:((t.innerText||t.textContent||"").trim()).slice(0,300),bboxNorm:{x:Math.max(0,Math.min(1,r.left/vw)),y:Math.max(0,Math.min(1,r.top/vh)),w:Math.max(0,Math.min(1,r.width/vw)),h:Math.max(0,Math.min(1,r.height/vh))}});return;}var a=t.closest("a[href]");if(!a)return;var href=a.getAttribute("href");if(!href||href.charAt(0)==="#")return;e.preventDefault();if(e.isTrusted)postLink(href,e.shiftKey);},true);',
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

  if (record.type === 'cowoo-html-preview:element-picked') {
    if (
      typeof record.selector !== 'string' ||
      record.selector.length === 0 ||
      record.selector.length > 512 ||
      typeof record.tagName !== 'string' ||
      record.tagName.length === 0 ||
      record.tagName.length > 64 ||
      typeof record.textSnippet !== 'string'
    ) {
      return null
    }
    const rawBox = record.bboxNorm as Record<string, unknown> | undefined
    const bboxNorm =
      rawBox &&
      typeof rawBox.x === 'number' &&
      typeof rawBox.y === 'number' &&
      typeof rawBox.w === 'number' &&
      typeof rawBox.h === 'number'
        ? { x: rawBox.x, y: rawBox.y, w: rawBox.w, h: rawBox.h }
        : undefined
    return {
      type: 'element-picked',
      selector: record.selector,
      tagName: record.tagName,
      textSnippet: record.textSnippet.slice(0, 400),
      ...(bboxNorm ? { bboxNorm } : {})
    }
  }

  return null
}
