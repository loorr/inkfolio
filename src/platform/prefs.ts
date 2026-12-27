import { useSyncExternalStore } from 'react'
import { DEFAULT_PDF_OPTIONS, normalizeOptions, type PdfOptions } from '../pdf/options'

export type Mode = 'read' | 'split' | 'edit'
export type Theme = 'system' | 'light' | 'dark'

export interface Prefs {
  /** 打开文件时的模式；默认阅读 */
  mode: Mode
  theme: Theme
  /** 编辑区占比 */
  split: number
  outline: boolean
  /** 平时收起工具栏，鼠标移到顶部时才出现 */
  autoHide: boolean
  outlineWidth: number
  /** 正文最大宽度（像素） */
  pageWidth: number
  zoom: number
  fontSize: number
  lineHeight: number
  font: 'serif' | 'sans'
  /** 单个换行也当作换行 */
  breaks: boolean
  syncScroll: boolean
  editorFontSize: number
  lineNumbers: boolean
  remoteImages: boolean
  /** 自动接管 file:// 下的 Markdown 文件 */
  autoOpen: boolean
  /** 多个文档合并在一个浏览器标签页里 */
  tabs: boolean
  /** 打开文件夹时，侧栏显示文件还是目录 */
  side: 'files' | 'outline'
  /** 选中文字后：显示翻译按钮、直接翻译、不处理 */
  pickTranslate: 'button' | 'instant' | 'off'
  pdf: PdfOptions
}

export const DEFAULT_PREFS: Prefs = {
  mode: 'read', theme: 'system', split: 0.48, outline: true, autoHide: false, outlineWidth: 248, pageWidth: 780, zoom: 1, fontSize: 17, lineHeight: 1.8,
  font: 'serif', breaks: false, syncScroll: true, editorFontSize: 14, lineNumbers: false, remoteImages: true, autoOpen: true, tabs: true, side: 'files', pickTranslate: 'button', pdf: DEFAULT_PDF_OPTIONS,
}

const KEY = 'prefs'
let current: Prefs = DEFAULT_PREFS
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((f) => f())

function merge(stored: unknown): Prefs {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Prefs>
  const out = { ...DEFAULT_PREFS } as Record<string, unknown>
  // 类型对不上的旧值直接丢弃，坏数据不至于让页面打不开。
  for (const [k, v] of Object.entries(DEFAULT_PREFS)) if (k in s && typeof (s as Record<string, unknown>)[k] === typeof v) out[k] = (s as Record<string, unknown>)[k]
  out.pdf = normalizeOptions(s.pdf)
  return out as unknown as Prefs
}

export async function loadPrefs(): Promise<Prefs> {
  try {
    current = merge((await chrome.storage.local.get(KEY))[KEY])
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[KEY]) return
      const next = merge(changes[KEY].newValue)
      if (JSON.stringify(next) === JSON.stringify(current)) return
      current = next
      emit()
    })
  } catch (e) {
    console.warn('读取设置失败，使用默认值', e)
  }
  emit()
  return current
}

let timer: ReturnType<typeof setTimeout> | undefined
export function setPrefs(patch: Partial<Prefs>): void {
  current = { ...current, ...patch }
  emit()
  clearTimeout(timer)
  timer = setTimeout(() => void chrome.storage?.local.set({ [KEY]: current }), 200)
}

export const getPrefs = () => current
export const usePrefs = () => useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), getPrefs)
