import type { Options } from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'

type RemarkPlugins = NonNullable<Options['remarkPlugins']>
type RehypePlugins = NonNullable<Options['rehypePlugins']>

const MATH_SIGNAL = /\$/

const KATEX_OPTIONS = { throwOnError: false, strict: false } as const

const mathRemarkCache = new WeakMap<RemarkPlugins, RemarkPlugins>()
const mathRehypeCache = new WeakMap<RehypePlugins, RehypePlugins>()

export const EMPTY_REHYPE_PLUGINS: RehypePlugins = []

/**
 * Math only costs anything when a delimiter is present: plugins are attached per message so the
 * common case (no formulas) never pays the KaTeX parse cost.
 */
export function hasMarkdownMath(text: string): boolean {
  return MATH_SIGNAL.test(text)
}

export function withMathRemarkPlugins(base: RemarkPlugins, enabled: boolean): RemarkPlugins {
  if (!enabled) return base
  let plugins = mathRemarkCache.get(base)
  if (!plugins) {
    plugins = [...base, remarkMath]
    mathRemarkCache.set(base, plugins)
  }
  return plugins
}

export function withMathRehypePlugins(base: RehypePlugins, enabled: boolean): RehypePlugins {
  if (!enabled) return base
  let plugins = mathRehypeCache.get(base)
  if (!plugins) {
    plugins = [...base, [rehypeKatex, KATEX_OPTIONS]]
    mathRehypeCache.set(base, plugins)
  }
  return plugins
}
