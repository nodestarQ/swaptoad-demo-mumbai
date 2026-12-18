/**
 * English or Simplified Chinese. The English text is the key: `t('open a pack')` shows it as written in English and
 * looks it up in lib/i18n/zh in Chinese. A string with no Chinese yet shows in English, `pnpm i18n` lists those.
 *
 *   t('{n} codes left', { n })   placeholders in braces, the same names in both languages
 *
 * Plurals: Chinese has none, so `n === 1 ? t('1 person') : t('{n} people', { n })` keeps both keys. Staff screens stay
 * English on purpose. Card names stay English everywhere, so players trading across languages mean the same toad
 */
import { zh } from './i18n/zh'

export type Lang = 'en' | 'zh'
const KEY = 'swaptoad.lang'

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'en' || saved === 'zh') return saved
  } catch {
    /* no storage (private mode): follow the phone */
  }
  // swaptoad.xyz/zh/ is the page with the Chinese link preview: whoever opens a link from there starts in Chinese
  if (location.pathname.startsWith('/zh/')) return 'zh'
  return (navigator.languages ?? [navigator.language]).some((l) => /^zh/i.test(l)) ? 'zh' : 'en'
}

export const LANG = $state({ code: initial() })

function mark(l: Lang) {
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en'
  // the address follows too, so one copied from the address bar previews in the same language. No reload: both pages
  // are the same app, the router only reads what's after the #
  const path = l === 'zh' ? '/zh/' : '/'
  if ((location.pathname === '/' || location.pathname === '/zh/') && location.pathname !== path)
    history.replaceState(history.state, '', `${path}${location.search}${location.hash}`)
}
mark(LANG.code)

export function setLang(l: Lang) {
  LANG.code = l
  mark(l)
  try {
    localStorage.setItem(KEY, l)
  } catch {
    /* it just won't be remembered */
  }
}

const missing = new Set<string>()

export function t(en: string, vars?: Record<string, string | number | bigint>): string {
  let out = en
  if (LANG.code === 'zh') {
    const hit = zh[en]
    if (hit !== undefined) out = hit
    else if (import.meta.env.DEV && !missing.has(en)) {
      missing.add(en)
      console.warn('[i18n] no Chinese for', JSON.stringify(en))
    }
  }
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
  return out
}
