import { expect, it } from 'vitest'
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_NATIVE_CHAT_VISUALS_ARTIFACTS,
  WHALED_RIPGREP_LICENSE_ARTIFACTS,
  WHALED_SERVER_ENTRY_FILENAME,
  WHALED_WINDOWS_REGISTRY_FILENAME,
  whaledArtifactFilenames,
  whaledRipgrepArtifact,
  whaledTemplateCommonFilenames,
  whaledTemplatePackagedRipgrep
} from './whaled-artifacts'
import {
  whaledStandaloneTargetNativeArtifacts,
  whaledStandaloneTemplateCommonFilenames
} from './whaled-standalone-artifacts'

function rootWorkerEntries(filenames: string[]): string[] {
  return filenames.filter((name) => !name.includes('/') && name.endsWith('.js')).sort()
}

// A misnamed or missing entry here only surfaces as "entry not found" when a worker
// first spawns on a remote host (#54917: the list named computer-use-sidecar-entry.js,
// which no build emits; the bundles emit computer-sidecar.js).
it('standalone slots ship exactly the Node slots’ worker entries', () => {
  const nodeWorkers = rootWorkerEntries(whaledTemplateCommonFilenames([])).filter(
    // The compiled whaled binary replaces the launcher and server bundles.
    (name) => name !== WHALED_LAUNCHER_FILENAME && name !== WHALED_SERVER_ENTRY_FILENAME
  )
  expect(rootWorkerEntries(whaledStandaloneTemplateCommonFilenames([]))).toEqual(nodeWorkers)
})

// The build stages resources/licenses/ripgrep verbatim; a stale name here (the list
// used to declare ripgrep/licenses/COPYING) breaks full artifact hashing at build time.
it('standalone slots list exactly the staged ripgrep license files', () => {
  expect(
    whaledStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('ripgrep/licenses/')
    )
  ).toEqual([...WHALED_RIPGREP_LICENSE_ARTIFACTS])
})

// Same staging, same risk: the list used to declare native-chat-visuals/*.png files
// that no longer exist in resources/native-chat-visuals.
it('standalone slots list exactly the staged native-chat-visuals files', () => {
  expect(
    whaledStandaloneTemplateCommonFilenames([]).filter((name) =>
      name.startsWith('native-chat-visuals/')
    )
  ).toEqual([...WHALED_NATIVE_CHAT_VISUALS_ARTIFACTS])
})

// Desktop packaging deduplicates ripgrep in every template; a schema-6 standalone
// manifest must stay referenceable or the post-compaction verify refuses the app.
it('accepts packaged ripgrep references for schema 5 and standalone schema 6', () => {
  for (const schemaVersion of [5, 6]) {
    expect(whaledTemplatePackagedRipgrep(schemaVersion, 'darwin-arm64', true)).toBe(
      whaledRipgrepArtifact('darwin-arm64')
    )
  }
  expect(() => whaledTemplatePackagedRipgrep(3, 'darwin-arm64', true)).toThrow(
    /Invalid packaged ripgrep/
  )
})

// Its readers (WSL install check, managed policy, PATH) only resolve the staged binding in a slot.
it('every Windows slot carries the registry binding, so a build or install without it fails', () => {
  for (const target of ['win32-x64', 'win32-arm64']) {
    expect(whaledArtifactFilenames(target, [])).toContain(WHALED_WINDOWS_REGISTRY_FILENAME)
    expect(whaledStandaloneTargetNativeArtifacts(target)).toContain(
      WHALED_WINDOWS_REGISTRY_FILENAME
    )
  }
  expect(whaledArtifactFilenames('linux-x64-glibc', [])).not.toContain(
    WHALED_WINDOWS_REGISTRY_FILENAME
  )
})
