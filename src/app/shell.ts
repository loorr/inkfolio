/** 整个页面共用的状态：对话框和提示。文档自己的状态在 session.ts。 */
import { Store, useStore } from './store'

export type Dialog = 'pdf' | 'settings' | 'authorize' | 'conflict' | 'shortcuts' | 'translate' | 'guide' | null

interface ShellState {
  dialog: Dialog
  toast: { text: string; tone: 'info' | 'error'; key: number } | null
}

class Shell extends Store<ShellState> {
  private timer: ReturnType<typeof setTimeout> | undefined
  private serial = 0
  open(dialog: Dialog): void {
    this.set({ dialog })
  }
  toast(text: string, tone: 'info' | 'error' = 'info'): void {
    clearTimeout(this.timer)
    this.set({ toast: { text, tone, key: ++this.serial } })
    this.timer = setTimeout(() => this.set({ toast: null }), tone === 'error' ? 7000 : 2600)
  }
}

export const shell = new Shell({ dialog: null, toast: null })
export const useShell = () => useStore(shell)
