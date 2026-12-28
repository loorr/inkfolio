import { useEffect, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { fill, pattern } from '../platform/i18n'
import { usePrefs } from '../platform/prefs'
import { msg } from '../platform/i18n'

const PATHS = {
  outline: 'M4 6h16M4 12h10M4 18h13',
  read: 'M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13',
  split: 'M4 5h16v14H4zM12 5v14',
  edit: 'M4 20l1-4L16.5 4.5a2 2 0 013 3L8 19zM14.5 6.5l3 3',
  open: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  pdf: 'M12 4v11M8 11l4 4 4-4M5 19h14',
  translate: 'M4 6h9M8.5 4v2M11 6c-1 4-3.5 6.5-7 8M6 9c1.2 2.4 3.2 4 6 5M13 20l4-10 4 10M14.4 17h5.2',
  type: 'M5 19L10 5h1l5 14M6.7 14.5h7.6M17 11h4M19 11v8',
  settings: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19 12l2-1-1-3-2.2.4-1.6-1.6L16.6 4.6 13.6 3.6 12.5 5.6h-1L10.4 3.6l-3 1 .4 2.2-1.6 1.6L4 8l-1 3 2 1-2 1 1 3 2.2-.4 1.6 1.6-.4 2.2 3 1 1.1-2h1l1.1 2 3-1-.4-2.2 1.6-1.6L20 16l1-3z',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  close: 'M6 6l12 12M18 6L6 18',
  undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 010 12h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 000 12h3',
  find: 'M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM15.5 15.5L20 20',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4',
  add: 'M12 5v14M5 12h14',
  refresh: 'M19 12a7 7 0 11-2-5l2 2M19 4v5h-5',
  folder: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  chevron: 'M9 6l6 6-6 6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
} as const
export type IconName = keyof typeof PATHS

export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 2.6 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={PATHS[name]} />
  </svg>
)

/** 带格式的句子：**加粗**、`按键`。填进去的内容原样显示，不当作格式。 */
export const rich = (text: TemplateStringsArray, ...args: unknown[]): ReactNode =>
  pattern(text).split(/(\*\*.+?\*\*|`.+?`)/).map((s, i) =>
    s.startsWith('**') ? <strong key={i}>{fill(s.slice(2, -2), args)}</strong> : s.startsWith('`') ? <kbd key={i}>{fill(s.slice(1, -1), args)}</kbd> : fill(s, args),
  )

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; label: string; active?: boolean; showLabel?: boolean; keys?: string }

/** 工具栏按钮：图标 + 悬停提示（含快捷键）。 */
export const Tool = ({ icon, label, active, showLabel, keys, className = '', ...rest }: ButtonProps) => (
  <button type="button" className={`tool ${active ? 'on' : ''} ${className}`} aria-label={label} aria-pressed={active} title={keys ? msg`${label}（${keys}）` : label} {...rest}>
    {icon && <Icon name={icon} />}
    {showLabel && <span>{label}</span>}
  </button>
)

/** 当前是不是深色：跟随系统，或者按设置。 */
export function useDark(): boolean {
  const { theme } = usePrefs()
  const system = useSyncExternalStore(
    (f) => {
      const q = matchMedia('(prefers-color-scheme: dark)')
      q.addEventListener('change', f)
      return () => q.removeEventListener('change', f)
    },
    () => matchMedia('(prefers-color-scheme: dark)').matches,
  )
  return theme === 'system' ? system : theme === 'dark'
}

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
export const keys = (combo: string) =>
  isMac ? combo.replace('Mod', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replace(/\+/g, '') : combo.replace('Mod', 'Ctrl')

export function DialogBox({ title, onClose, children, wide, actions }: { title: string; onClose(): void; children: ReactNode; wide?: boolean; actions?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal?.()
    return () => d.close?.()
  }, [])
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? 'wide' : ''}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-inner">
        <header>
          <h2>{title}</h2>
          <Tool icon="close" label={msg('关闭')} onClick={onClose} />
        </header>
        <div className="dialog-body">{children}</div>
        {actions && <footer>{actions}</footer>}
      </div>
    </dialog>
  )
}

export const Row = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <label className="row">
    <span className="row-label">
      {label}
      {hint && <small>{hint}</small>}
    </span>
    <span className="row-control">{children}</span>
  </label>
)

export const Switch = ({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label: string }) => (
  <input type="checkbox" role="switch" className="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
)

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange(v: T): void; label: string }) {
  return (
    <span className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  )
}

export function Slider({ value, min, max, step, onChange, format, label }: { value: number; min: number; max: number; step: number; onChange(v: number): void; format?(v: number): string; label: string }) {
  return (
    <span className="slider">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <output>{format ? format(value) : value}</output>
    </span>
  )
}
