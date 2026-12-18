import { ipcRenderer } from 'electron'

// A recreated main window may finish loading before React has mounted its bridge.
export function navigationListener<T>(channel: string) {
  let pending: { target: T } | undefined
  const listeners = new Set<(target: T) => void>()
  ipcRenderer.on('cowoo:' + channel, (_event, target: T) => {
    if (!listeners.size) pending = { target }
    else for (const listener of listeners) listener(target)
  })
  return (listener: (target: T) => void) => {
    listeners.add(listener)
    if (pending) {
      const { target } = pending
      pending = undefined
      listener(target)
    }
    return () => listeners.delete(listener)
  }
}
