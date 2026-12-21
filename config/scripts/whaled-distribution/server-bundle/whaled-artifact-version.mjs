import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  WHALED_MOBILE_WEB_MANIFEST,
  WHALED_VERSION,
  whaledArtifactFilenames
} from '../../../../src/shared/remote-runtime/whaled-distribution/whaled-artifacts.ts'
import { whaledStandaloneArtifactFilenames } from '../../../../src/shared/remote-runtime/whaled-distribution/whaled-standalone-artifacts.ts'
import { readWhaledMobileWebAssetFilenames } from './whaled-mobile-web-bundle.mjs'

/** The runtime enters through `.runtime-node`'s executableSha256 string, never its bytes (design D2). */
export function computeWhaledFullVersion(
  artifactDir,
  { target, agentBrowserFilename, standalone = false }
) {
  const hash = createHash('sha256')
  const filenames = standalone
    ? whaledStandaloneArtifactFilenames(
        target,
        existsSync(join(artifactDir, WHALED_MOBILE_WEB_MANIFEST))
          ? readWhaledMobileWebAssetFilenames(artifactDir)
          : null
      )
    : whaledArtifactFilenames(target, readWhaledMobileWebAssetFilenames(artifactDir))
  for (const filename of filenames) {
    const artifactPath = join(artifactDir, filename)
    if (!existsSync(artifactPath)) {
      const manifestFile = standalone
        ? 'src/shared/remote-runtime/whaled-distribution/whaled-standalone-artifacts.ts'
        : 'src/shared/remote-runtime/whaled-distribution/whaled-artifacts.ts'
      throw new Error(
        `whaled declares ${filename} in ${standalone ? 'STANDALONE_COMMON_FILES' : 'WHALED_ARTIFACTS'} ` +
          `but never emitted it. Add the build step, or drop it from ${manifestFile}.`
      )
    }
    hash.update(readFileSync(artifactPath))
  }
  if (agentBrowserFilename && existsSync(join(artifactDir, agentBrowserFilename))) {
    hash.update(readFileSync(join(artifactDir, agentBrowserFilename)))
  }
  return `${WHALED_VERSION}+${hash.digest('hex').slice(0, 12)}`
}
