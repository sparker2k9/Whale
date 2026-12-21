import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import {
  WHALED_MOBILE_WEB_DIR,
  WHALED_MOBILE_WEB_MANIFEST,
  WHALED_NODE_RUNTIME_MARKER_FILENAME,
  WHALED_SERVER_TARGET_FILENAME,
  WHALED_TEMPLATE_MANIFEST_FILENAME,
  WHALED_TEMPLATE_TARGETS_DIR,
  WHALED_VERSION_FILENAME,
  compareCodeUnits,
  isWhaledMobileWebAssetPath
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import {
  pinnedNodeRuntimeAsset,
  type NodeRuntimeTarget
} from '../../../shared/node-runtime/node-runtime-pin'
import { findWhaledCachePath } from '../../node-runtime/whaled-cache-path'
import type { PinnedRuntimeMaterializeOptions } from '../../node-runtime/pinned-runtime-materializer'
import {
  readWhaledArtifactVerificationRecord,
  type WhaledArtifactVerificationRecord
} from './whaled-artifact-verification-record'
import { whaledArtifactSlotName } from './whaled-artifact-slot-name'
import {
  recordedSlotFromSignatures,
  rememberVerification,
  sameHashes,
  slotMatchesRecord,
  verifiedArtifactIdentity,
  verifyCompleteArtifact
} from './whaled-artifact-source-verification'
import {
  resolveExpectedTemplateSha256,
  resolveTemplateArtifactSources
} from './whaled-template-sources'
import {
  isStandaloneBunTemplateManifest,
  WhaledTemplateManifestSchema,
  resolveManifestTarget,
  type WhaledTemplateManifest
} from './whaled-template-manifest'
import { WhaledArtifactsUnavailableError } from '../diagnostics/whaled-host-unavailable'

type MaterializeOptions = PinnedRuntimeMaterializeOptions & {
  templateDir?: string
  cacheRoot?: string
  /** WSL wake only: trust recorded stat signatures instead of rehashing bytes. */
  trustVerificationRecord?: boolean
}

const materializations = new Map<string, Promise<string>>()
// Retain handed-out slots: concurrent deployments may still be reading them.
const materializedVersions = new Set<string>()
// Callers that trust no record on disk (SSH, local serve) remember what this process hashed.
const processVerificationRecords = new Map<string, WhaledArtifactVerificationRecord>()

export function materializedWhaledArtifactVersions(): ReadonlySet<string> {
  return materializedVersions
}

/** Reference the runtime separately from the verified slot. */
export async function materializeWhaledArtifact(
  target: NodeRuntimeTarget,
  options: MaterializeOptions = {}
): Promise<string> {
  options.signal?.throwIfAborted()
  const templateDir = options.templateDir ?? resolveWhaledTemplateDir()
  const cacheRoot =
    options.cacheRoot ?? join(getAppEnvironment().getPath('userData'), 'whaled-artifacts')
  const trustVerificationRecord = options.trustVerificationRecord === true
  // SSH/local callers must not join fills that trust verification records.
  const key = `${templateDir}\0${cacheRoot}\0${target}\0${trustVerificationRecord}`
  const existing = materializations.get(key)
  if (existing) {
    return waitForPromiseWithSignal(existing, options.signal)
  }
  // Cancellation detaches one caller; the bounded cache fill still serves other deployments.
  const pending = assembleWhaledArtifact({
    templateDir,
    cacheRoot,
    target,
    trustVerificationRecord
  }).finally(() => materializations.delete(key))
  materializations.set(key, pending)
  return waitForPromiseWithSignal(pending, options.signal)
}

export async function assembleWhaledArtifact(args: {
  templateDir: string
  cacheRoot: string
  target: NodeRuntimeTarget
  manifest?: WhaledTemplateManifest
  now?: () => number
  /** Disabled for SSH/local serve: no record on disk, only what this process already hashed. */
  trustVerificationRecord?: boolean
}): Promise<string> {
  const trust = args.trustVerificationRecord === true
  const manifest = args.manifest ?? (await readTemplateManifest(args.templateDir))
  const mobileWebAssets = templateMobileWebAssets(manifest)
  const sources = resolveTemplateArtifactSources(
    args.templateDir,
    args.target,
    manifest,
    mobileWebAssets
  )
  const expected = resolveExpectedTemplateSha256(args.target, manifest, mobileWebAssets)
  const targetRoot = join(args.cacheRoot, args.target)
  const nowMs = (args.now ?? Date.now)()
  const record = trust
    ? await readWhaledArtifactVerificationRecord(targetRoot)
    : (processVerificationRecords.get(targetRoot) ?? null)
  const identity = await verifiedArtifactIdentity(sources, expected, record, nowMs)
  const remember = (slot: Parameters<typeof rememberVerification>[3]): Promise<void> =>
    trust
      ? rememberVerification(targetRoot, record, identity, slot)
      : rememberVerification(targetRoot, record, identity, slot, async (root, next) => {
          processVerificationRecords.set(root, next)
        })
  await verifyTemplateMarkers(args.templateDir, args.target, manifest)
  const { fullVersion, sourceHashes } = identity
  const recordedSlot =
    record && record.contentDigest === identity.contentDigest && sameHashes(record, sourceHashes)
      ? record.slot
      : null
  let verifiedSlot: WhaledArtifactVerificationRecord['slot'] = null
  const cached = await findWhaledCachePath(
    (attempt) => join(targetRoot, whaledArtifactSlotName(fullVersion, attempt)),
    async (path) => {
      if (await slotMatchesRecord(path, fullVersion, sources, recordedSlot, nowMs)) {
        verifiedSlot = recordedSlot
        return true
      }
      const signatures = await verifyCompleteArtifact(
        path,
        fullVersion,
        sources,
        sourceHashes,
        nowMs
      )
      if (!signatures) {
        return false
      }
      verifiedSlot = recordedSlotFromSignatures(path, sources, signatures)
      return true
    }
  )
  const targetDir = cached.path
  materializedVersions.add(fullVersion)
  if (cached.verified) {
    const now = new Date()
    await utimes(targetDir, now, now).catch(() => undefined)
    await remember(verifiedSlot)
    return targetDir
  }
  await mkdir(targetRoot, { recursive: true })
  const stagingDir = join(targetRoot, `.staging-${process.pid}-${randomUUID()}`)
  try {
    for (const source of sources) {
      const destination = join(stagingDir, source.filename)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(source.path, destination)
      if (source.executable && !args.target.startsWith('win32-')) {
        await chmod(destination, 0o755)
      }
    }
    await writeFile(join(stagingDir, WHALED_VERSION_FILENAME), `${fullVersion}\n`, { mode: 0o600 })
    if (!(await verifyCompleteArtifact(stagingDir, fullVersion, sources, sourceHashes, nowMs))) {
      throw new Error('Whaled artifact sources changed while copying')
    }
    try {
      await rename(stagingDir, targetDir)
    } catch (error) {
      if (!(await verifyCompleteArtifact(targetDir, fullVersion, sources, sourceHashes, nowMs))) {
        throw new Error(`Whaled artifact cache entry is unavailable or corrupted: ${targetDir}`, {
          cause: error
        })
      }
    }
    // Fresh copies are unsettled, so the next launch must hash again.
    await remember(null)
    return targetDir
  } finally {
    await rm(stagingDir, { recursive: true, force: true })
  }
}

/** Read asset names from the verified template manifest without extra WSL-wake file reads. */
function templateMobileWebAssets(manifest: WhaledTemplateManifest): string[] {
  const prefix = `${WHALED_MOBILE_WEB_DIR}/`
  const assets = Object.keys(manifest.commonSha256).filter(
    (filename) => filename.startsWith(prefix) && filename !== WHALED_MOBILE_WEB_MANIFEST
  )
  // Asset names become slot copy destinations; reject paths that escape.
  const unsafe = assets.find(
    (filename) => !isWhaledMobileWebAssetPath(filename.slice(prefix.length))
  )
  if (unsafe) {
    throw new Error(`Packaged whaled template names an unsafe page asset: ${unsafe}`)
  }
  return assets.sort(compareCodeUnits)
}

async function readTemplateManifest(templateDir: string): Promise<WhaledTemplateManifest> {
  return WhaledTemplateManifestSchema.parse(
    JSON.parse(await readFile(join(templateDir, WHALED_TEMPLATE_MANIFEST_FILENAME), 'utf8'))
  )
}

async function verifyTemplateMarkers(
  templateDir: string,
  target: NodeRuntimeTarget,
  manifest: WhaledTemplateManifest
): Promise<void> {
  const resolvedTarget = resolveManifestTarget(manifest, target)
  const targetDir = join(templateDir, WHALED_TEMPLATE_TARGETS_DIR, resolvedTarget)
  if (
    (await readFile(join(targetDir, WHALED_SERVER_TARGET_FILENAME), 'utf8')).trim() !==
    resolvedTarget
  ) {
    throw new Error(`Packaged whaled template target identity does not match ${resolvedTarget}`)
  }
  if (isStandaloneBunTemplateManifest(manifest)) {
    return
  }
  // Match this client’s runtime pin: it is the runtime the client will upload.
  const runtimeReference = await readFile(
    join(targetDir, WHALED_NODE_RUNTIME_MARKER_FILENAME),
    'utf8'
  )
  if (runtimeReference.trim() !== pinnedNodeRuntimeAsset(target).executableSha256) {
    throw new Error(`Packaged whaled template ${target} does not reference the pinned Node`)
  }
}

export function getWhaledTemplateCandidates(): string[] {
  const candidates: string[] = []
  if (process.env.WHALE_WHALED_TEMPLATE_PATH) {
    candidates.push(process.env.WHALE_WHALED_TEMPLATE_PATH)
  }
  if (process.resourcesPath) {
    candidates.push(join(process.resourcesPath, 'whaled-template'))
  }
  const appPath = getAppEnvironment().getAppPath()
  candidates.push(
    join(appPath, 'out', 'whaled-template'),
    join(appPath, 'resources', 'whaled-template')
  )
  return [...new Set(candidates)]
}

export function hasWhaledTemplate(): boolean {
  return getWhaledTemplateCandidates().some((candidate) => existsSync(candidate))
}

function resolveWhaledTemplateDir(): string {
  const found = getWhaledTemplateCandidates().find((candidate) => existsSync(candidate))
  if (!found) {
    throw new WhaledArtifactsUnavailableError('The packaged whaled deployment template is missing')
  }
  return found
}

export function resetWhaledArtifactMaterializationsForTests(): void {
  materializations.clear()
  processVerificationRecords.clear()
}
