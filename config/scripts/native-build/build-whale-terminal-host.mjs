import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildRustBinary, parseGlibcFloorArg, rustBinaryFingerprint } from './rust-binary-build.mjs'

const TERMINAL_HOST_SPEC = {
  crateName: 'whale-terminal-host',
  wrapperScript: 'config/scripts/native-build/build-whale-terminal-host.mjs',
  fallbackLabel: 'Node daemon'
}

export function whaleTerminalHostFingerprint(
  root,
  platform,
  arch,
  targetTriple = 'host',
  glibcFloor = 'desktop'
) {
  return rustBinaryFingerprint(TERMINAL_HOST_SPEC, root, platform, arch, targetTriple, glibcFloor)
}

export function buildWhaleTerminalHost(
  output,
  arch = process.arch,
  { platform = process.platform, optional = false, glibcFloor = 'desktop' } = {}
) {
  return buildRustBinary(TERMINAL_HOST_SPEC, output, arch, { platform, optional, glibcFloor })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const binName = process.platform === 'win32' ? 'whale-terminal-host.exe' : 'whale-terminal-host'
  buildWhaleTerminalHost(
    resolve('native/whale-terminal-host/.build', `${process.platform}-${process.arch}`, binName),
    process.arch,
    { glibcFloor: parseGlibcFloorArg() }
  )
}
