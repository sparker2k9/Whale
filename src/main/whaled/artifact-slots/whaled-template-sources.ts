import { dirname, join } from 'node:path'
import {
  WHALED_TEMPLATE_TARGETS_DIR,
  isWhaledExecutableArtifact,
  whaledArtifactFilenames,
  whaledTemplateCommonFilenames,
  whaledTemplatePackagedRipgrep,
  whaledTemplateTargetFilenames
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import {
  whaledStandaloneArtifactFilenames,
  whaledStandaloneTemplateCommonFilenames,
  whaledStandaloneTemplateTargetFilenames
} from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-artifacts'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import type { ArtifactSource, ExpectedSha256 } from './whaled-artifact-source-verification'
import {
  isStandaloneBunTemplateManifest,
  resolveManifestTarget,
  type WhaledTemplateManifest
} from './whaled-template-manifest'
import { WhaledHostUnsupportedError } from '../diagnostics/whaled-host-unavailable'

export function resolveTemplateArtifactSources(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: WhaledTemplateManifest,
  mobileWebAssets: readonly string[]
): ArtifactSource[] {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetDir = join(templateDir, WHALED_TEMPLATE_TARGETS_DIR, resolvedTarget)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new WhaledHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone Whale server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new WhaledHostUnsupportedError(`Packaged whaled template does not support ${target}`)
  }
  const packagedRipgrep = whaledTemplatePackagedRipgrep(
    manifest.schemaVersion,
    resolvedTarget,
    targetManifest.packagedRipgrep
  )
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const shared = manifest.packagedCommonPaths
  const targetFiles = new Set(
    standalone
      ? whaledStandaloneTemplateTargetFilenames(resolvedTarget)
      : whaledTemplateTargetFilenames(resolvedTarget)
  )
  const allFilenames = standalone
    ? whaledStandaloneArtifactFilenames(resolvedTarget, mobileWebAssets)
    : whaledArtifactFilenames(resolvedTarget, mobileWebAssets)
  const required = allFilenames.map((filename) => {
    const rel = shared && Object.hasOwn(shared, filename) ? shared[filename] : undefined
    const root =
      rel || filename === packagedRipgrep
        ? dirname(templateDir)
        : targetFiles.has(filename)
          ? targetDir
          : templateDir
    return {
      filename,
      path: join(root, ...(rel ?? filename).split('/')),
      executable: isWhaledExecutableArtifact(filename)
    }
  })
  if (!targetManifest.browserName) {
    return required
  }
  return [
    ...required,
    {
      filename: targetManifest.browserName,
      path: join(
        targetManifest.packagedBrowser ? dirname(templateDir) : targetDir,
        targetManifest.browserName
      ),
      executable: true
    }
  ]
}

export function resolveExpectedTemplateSha256(
  target: NodeRuntimeTarget,
  manifest: WhaledTemplateManifest,
  mobileWebAssets: readonly string[]
): Map<string, ExpectedSha256> {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetManifest = manifest.targets[resolvedTarget]
  if (!targetManifest) {
    if (isStandaloneBunTemplateManifest(manifest) && target === 'linux-x64-glibc217') {
      throw new WhaledHostUnsupportedError(
        'This host has Linux glibc below 2.28, which the standalone Whale server does not support (minimum glibc 2.28 required).'
      )
    }
    throw new WhaledHostUnsupportedError(`Packaged whaled template does not support ${target}`)
  }
  const standalone = isStandaloneBunTemplateManifest(manifest)
  const expected = new Map<string, ExpectedSha256>()
  const commonFiles = standalone
    ? whaledStandaloneTemplateCommonFilenames(mobileWebAssets)
    : whaledTemplateCommonFilenames(mobileWebAssets)
  for (const filename of commonFiles) {
    const sha256 = manifest.commonSha256[filename]
    if (!sha256) {
      throw new Error(`Packaged whaled template manifest omits ${filename}`)
    }
    expected.set(filename, { sha256, label: `whaled template ${filename}` })
  }
  const targetFiles = standalone
    ? whaledStandaloneTemplateTargetFilenames(resolvedTarget)
    : whaledTemplateTargetFilenames(resolvedTarget)
  for (const filename of targetFiles) {
    const sha256 = targetManifest.files[filename]
    if (!sha256) {
      throw new Error(`Packaged whaled template manifest omits ${target} ${filename}`)
    }
    expected.set(filename, { sha256, label: `${target} ${filename}` })
  }
  if (targetManifest.browserName && targetManifest.browserSha256) {
    if (expected.has(targetManifest.browserName)) {
      throw new Error(`Packaged whaled template ${target} browser name collides with a slot file`)
    }
    expected.set(targetManifest.browserName, {
      sha256: targetManifest.browserSha256,
      label: `${target} browser`
    })
  }
  return expected
}
