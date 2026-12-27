import { useSyncExternalStore } from 'react'

/** 最小的状态容器：改一次，通知一次。 */
export class Store<S> {
  private listeners = new Set<() => void>()
  constructor(public state: S) {}
  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  get = () => this.state
  set(patch: Partial<S>): void {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((f) => f())
  }
}

export const useStore = <S>(store: Store<S>): S => useSyncExternalStore(store.subscribe, store.get)
