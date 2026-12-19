import type { DaemonRuntimeInfo } from '@cowoo/shared'

export function wooSettingsResource<T>(
  read: (daemon: DaemonRuntimeInfo, signal: AbortSignal) => Promise<T>,
  write: (daemon: DaemonRuntimeInfo, value: T, base: T) => Promise<T>
) {
  const pending = new WeakMap<DaemonRuntimeInfo, Promise<void>>()
  return {
    async load(daemon: DaemonRuntimeInfo, signal: AbortSignal) {
      await pending.get(daemon)
      return read(daemon, signal)
    },
    editor(daemon: DaemonRuntimeInfo, initial: T) {
      let base = initial
      let latest: T | undefined
      return (value: T) => {
        latest = value
        const task = (pending.get(daemon) ?? Promise.resolve()).then(async () => {
          if (latest !== value) return
          base = await write(daemon, value, base)
          return base
        })
        // A quick return to settings must read after the previous editor's last write.
        pending.set(
          daemon,
          task.then(
            () => {},
            () => {}
          )
        )
        return task
      }
    }
  }
}
