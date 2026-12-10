import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { stopWindowsDaemonChild } from './windows-daemon-shutdown.js'

it('waits for the IPC child to finish cleanup and exit', async () => {
  const child = spawn(
    process.execPath,
    ['-e', 'process.on("disconnect",()=>setTimeout(()=>process.exit(0),75));process.send("ready")'],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true }
  )
  try {
    await once(child, 'message')
    const stopping = stopWindowsDaemonChild(child, 2_000)
    expect(child.exitCode).toBeNull()
    expect(await stopping).toBe('stopped')
    expect(child.exitCode).toBe(0)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
})

it('reports when the fallback killed a child that did not shut down', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000);process.send("ready")'], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    windowsHide: true
  })
  try {
    await once(child, 'message')
    expect(await stopWindowsDaemonChild(child, 25)).toBe('forced')
    expect(child.signalCode).toBe('SIGTERM')
    expect(await stopWindowsDaemonChild(child)).toBe('forced')
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
})

it('classifies a child that already exited unsuccessfully as unclean', async () => {
  const child = spawn(process.execPath, ['-e', 'process.exit(2)'], {
    stdio: 'ignore',
    windowsHide: true
  })
  await once(child, 'exit')
  expect(await stopWindowsDaemonChild(child)).toBe('forced')
})
