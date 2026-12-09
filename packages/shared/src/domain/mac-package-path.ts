const MAC_BUNDLE_EXTENSIONS = new Set([
  // Application and executable bundles
  '.app',
  '.appex',
  '.xpc',
  '.kext',
  '.dext',
  '.driver',
  '.plugin',
  '.qlgenerator',
  '.mdimporter',
  '.prefpane',
  '.saver',
  '.wdgt',
  '.action',
  '.workflow',
  '.service',
  // Installer and developer bundles
  '.pkg',
  '.mpkg',
  '.framework',
  '.xcframework',
  '.bundle',
  '.xcodeproj',
  '.xcworkspace',
  '.playground',
  '.xcassets',
  '.xcdatamodeld',
  '.doccarchive',
  '.dsym',
  // Document packages
  '.rtfd',
  '.pages',
  '.numbers',
  '.key',
  '.keynote',
  '.fcpbundle',
  '.photoslibrary',
  '.musiclibrary',
  '.tvlibrary',
  '.band',
  '.logicx',
  '.sketch',
  '.graffle',
  '.omnifocus',
  '.scptd',
  '.sparsebundle',
  '.vmwarevm',
  '.pvm'
])

export function isKnownMacBundleName(nameOrPath: string): boolean {
  const trimmed = nameOrPath.replace(/[\\/]+$/, '')
  const base = trimmed.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return false
  return MAC_BUNDLE_EXTENSIONS.has(base.slice(dot).toLowerCase())
}
