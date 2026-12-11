import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Only version-tagged release assets are pruned; aliases and update feeds are never touched.
const RELEASE_KEY_PATTERNS = [
  /^releases\/v(\d+\.\d+\.\d+)\//,
  /^mac\/Cowoo-(\d+\.\d+\.\d+)-/,
  /^windows\/Cowoo-(\d+\.\d+\.\d+)-x64-Setup\.exe/,
  /^windows\/releases\/v(\d+\.\d+\.\d+)\//
]

export function releaseVersionOfKey(key) {
  for (const pattern of RELEASE_KEY_PATTERNS) {
    const match = pattern.exec(key)
    if (match) return match[1]
  }
  return null
}

export function compareVersionsDesc(a, b) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return right[index] - left[index]
  }
  return 0
}

// Versions may be non-contiguous, so retention counts published versions instead of arithmetic.
export function planPrune(entries, { keep, currentVersion }) {
  const groups = new Map()
  for (const { key, size } of entries) {
    const version = releaseVersionOfKey(key)
    if (!version) continue
    const group = groups.get(version) ?? { version, keys: [], bytes: 0 }
    group.keys.push(key)
    group.bytes += size
    groups.set(version, group)
  }

  const ordered = [...groups.keys()].sort(compareVersionsDesc)
  const retained = new Set(ordered.slice(0, Math.max(keep, 1)))
  if (currentVersion) retained.add(currentVersion)

  return {
    retained: ordered.filter((version) => retained.has(version)),
    pruned: ordered
      .filter((version) => !retained.has(version))
      .map((version) => groups.get(version))
  }
}

function readConfig() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  if (!/^[a-f0-9]{32}$/.test(accountId)) throw new Error('Set CLOUDFLARE_ACCOUNT_ID.')
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY
  if (!accessKeyId || !secretAccessKey) {
    throw new Error('Set R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.')
  }
  const keep = Number(process.env.R2_KEEP_VERSIONS ?? 3)
  if (!Number.isInteger(keep) || keep < 1)
    throw new Error('R2_KEEP_VERSIONS must be a positive integer.')

  return {
    bucket: process.env.R2_BUCKET || 'cowoo-downloads',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    env: { ...process.env, AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey },
    keep,
    currentVersion: (process.env.TAG_NAME ?? '').replace(/^v/, '') || null,
    dryRun: process.argv.includes('--dry-run') || process.env.R2_PRUNE_DRY_RUN === '1'
  }
}

function r2(config, args) {
  return execFileSync('aws', ['--endpoint-url', config.endpoint, '--region', 'auto', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...config.env,
      AWS_PAGER: '',
      AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required',
      AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required'
    }
  })
}

function listEntries(config) {
  // The CLI paginates list-objects-v2 on its own, so one call covers the whole bucket.
  const output = r2(config, [
    's3api',
    'list-objects-v2',
    '--bucket',
    config.bucket,
    '--query',
    'Contents[].[Key,Size]',
    '--output',
    'json'
  ])
  return JSON.parse(output || '[]').map(([key, size]) => ({ key, size: Number(size) }))
}

function deleteObjects(config, keys) {
  for (let index = 0; index < keys.length; index += 200) {
    const objects = keys.slice(index, index + 200).map((Key) => ({ Key }))
    r2(config, [
      's3api',
      'delete-objects',
      '--bucket',
      config.bucket,
      '--delete',
      JSON.stringify({ Objects: objects, Quiet: true }),
      '--output',
      'json'
    ])
  }
}

function formatBytes(bytes) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`
}

function main() {
  const config = readConfig()
  const entries = listEntries(config)
  const { retained, pruned } = planPrune(entries, config)

  console.log(`Retaining ${retained.length} version(s): ${retained.join(', ') || 'none'}`)
  if (!pruned.length) {
    console.log(`Nothing to prune in ${config.bucket}.`)
    return
  }

  let freedBytes = 0
  const keys = []
  for (const group of pruned) {
    console.log(
      `Pruning v${group.version}: ${group.keys.length} object(s), ${formatBytes(group.bytes)}`
    )
    keys.push(...group.keys)
    freedBytes += group.bytes
  }

  if (config.dryRun) {
    console.log(`Dry run: would delete ${keys.length} object(s), ${formatBytes(freedBytes)}.`)
    return
  }

  deleteObjects(config, keys)
  console.log(`Pruned ${pruned.length} version(s): ${formatBytes(freedBytes)} freed.`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
