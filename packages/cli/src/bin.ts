#!/usr/bin/env node
import { runCowooCli } from './cli-runner.js'

async function readProcessStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const stdin =
    argv.includes('--stdin') && !process.stdin.isTTY ? await readProcessStdin() : undefined
  const exitCode = await runCowooCli(argv, {
    stdin,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text)
  })
  process.exitCode = exitCode
}

void main()
