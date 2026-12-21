import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildRustBinary, parseGlibcFloorArg, rustBinaryFingerprint } from './rust-binary-build.mjs'

const SIDECAR_SPEC = {
  crateName: 'whale-sidecar',
  wrapperScript: 'config/scripts/native-build/build-whale-sidecar.mjs',
  fallbackLabel: 'Node watcher'
}

export function whaleSidecarFingerprint(
  root,
  platform,
  arch,
  targetTriple = 'host',
  glibcFloor = 'desktop'
) {
  return rustBinaryFingerprint(SIDECAR_SPEC, root, platform, arch, targetTriple, glibcFloor)
}

export function buildWhaleSidecar(
  output,
  arch = process.arch,
  { platform = process.platform, optional = false, glibcFloor = 'desktop' } = {}
) {
  return buildRustBinary(SIDECAR_SPEC, output, arch, { platform, optional, glibcFloor })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const binName = process.platform === 'win32' ? 'whale-sidecar.exe' : 'whale-sidecar'
  buildWhaleSidecar(
    resolve('native/whale-sidecar/.build', `${process.platform}-${process.arch}`, binName),
    process.arch,
    { glibcFloor: parseGlibcFloorArg() }
  )
}
