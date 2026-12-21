/** Activate under a durable host fence/journal only after candidate readiness. Recover the incumbent only with safe profile state; retain changed state/snapshot for explicit recovery. */
import { logWhaledActivationOutcome } from '../activation/whaled-activation-outcome-log'
import { join } from 'node:path'
import type { WhaledHostTransport } from './whaled-host-transport'
import type { WhaledUpdateForce } from '../activation/whaled-update-plan'
import { WHALED_INSTALL_MODEL } from './remote-install-model'
import { computeRemoteInstallDir, readLocalFullVersion } from './remote-versioned-install'
import { readWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'
import type { WhaledActivationVerdict } from '../activation/whaled-activation-gate'
import type { WhaledTerminalCensus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import { installWhaledBundle } from './whaled-remote-install'
import type { InstallLockWait } from './remote-install-lock'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { WHALED_STARTUP_READINESS_TIMEOUT_MS } from '../../../shared/remote-runtime/whaled-distribution/whaled-profile-preflight'
import { materializeWhaledArtifact } from '../../whaled/artifact-slots/whaled-artifact-materializer'
import { readWhaledBundleTarget } from './whaled-deployment-target'
import { resolveWhaledRuntimeTarget } from '../lifecycle/whaled-runtime-target'
import {
  whaledNodeRuntimeInstallOptions,
  type NodeRuntimeDownloadBudget
} from './whaled-node-runtime-install-options'
import {
  whaledActivationFenceExists,
  resolveWhaledActivationReadinessTimeout,
  withWhaledActivationLock
} from '../activation/whaled-activation-lock'
import { activateInstalledWhaled } from '../activation/whaled-installed-activation'
import { whaledActivationFenceRefusal } from '../activation/whaled-activation-fence-hold'

export type WhaledDeployOptions = {
  conn: WhaledHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  /** An already assembled bundle; otherwise materialize the packaged template for this host. */
  localWhaledDir?: string
  /** The bundle's runtime target; read from `localWhaledDir` or probed when absent. */
  target?: NodeRuntimeTarget
  /** Where the pinned runtime archive is cached; defaults beside the whaled artifact cache. */
  runtimeCacheRoot?: string
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  /** Caller supplies a protocol-aware census; unanswered host evidence must never become zero live terminals. */
  census: WhaledTerminalCensus
  /** Bind census to its incumbent record; a changed locked record makes earlier counts unverifiable. */
  censusRecord?: WhaledActivationRecord
  /** WSL only: the record and fence this connect read moments ago; skips the same pre-upload reads. */
  preRead?: { record: WhaledActivationRecord; fenceOpen: boolean }
  /** WSL only: a same-version deploy skips its fence; the caller's wake re-checks under its own. */
  sameVersionFencedByCaller?: boolean
  /** Recount under fence just before stopping the same incumbent; uploads may outdate initial counts and failures stay unverifiable. */
  recountCensus: () => Promise<WhaledTerminalCensus>
  /** Best-effort reopen when incumbent keeps serving; admission also expires server-side. */
  releaseIncumbentAdmission: () => Promise<void>
  force?: WhaledUpdateForce
  /** The Whale app version activating, recorded so an older client never downgrades the host. */
  appVersion?: string
  /** Reapply version policy under lock because peer activation/stop may land during upload. */
  admitRecord?: (record: WhaledActivationRecord, candidateVersion: string) => string | null
  readinessTimeoutMs?: number
  /** WSL only; SSH hosts always re-hash the runtime (see `installWhaledBundle`). */
  recordedNodeRuntimeProbe?: boolean
  /** WSL only: bounded Node runtime downloads; SSH keeps the default timing. */
  nodeRuntimeDownload?: NodeRuntimeDownloadBudget
  /** WSL only: the host is a distro on this machine (see `installWhaledBundle`). */
  localWslHost?: boolean
  /** Another install holds this version's lock; lets the UI say what the connect waits for. */
  onInstallLockWait?: (wait: InstallLockWait | null) => void
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
}

export type WhaledDeployResult =
  | { outcome: 'installed-and-activated'; fullVersion: string; verdict: WhaledActivationVerdict }
  | { outcome: 'already-active'; fullVersion: string }
  | {
      outcome: 'installed-not-activated'
      fullVersion: string
      code: string
      reason: string
      /** The candidate's own preflight or launch check failed; a deferral never sets this. */
      startCheckFailed?: true
      /** This deploy uploaded the slot rather than finding it already installed. */
      freshlyInstalled?: true
      /** Full force may pass this uncounted-census deferral once the candidate proves no daemon. */
      forceable?: true
      liveTerminals?: number
    }

export async function deployWhaled(
  input: WhaledDeployOptions,
  retryClearedFence = true
): Promise<WhaledDeployResult> {
  const target =
    input.target ??
    (input.localWhaledDir
      ? readWhaledBundleTarget(input.localWhaledDir)
      : await resolveWhaledRuntimeTarget(input))
  const runtimeCacheRoot =
    input.runtimeCacheRoot ?? join(getAppEnvironment().getPath('userData'), 'whaled-artifacts')
  const options = {
    ...input,
    target,
    readinessTimeoutMs: resolveWhaledActivationReadinessTimeout(
      input.readinessTimeoutMs,
      WHALED_STARTUP_READINESS_TIMEOUT_MS
    ),
    ...whaledNodeRuntimeInstallOptions(target, runtimeCacheRoot, input),
    localWhaledDir:
      input.localWhaledDir ?? (await materializeWhaledArtifact(target, { signal: input.signal }))
  }
  const fullVersion = readLocalFullVersion(options.localWhaledDir)
  const remoteDir = computeRemoteInstallDir(WHALED_INSTALL_MODEL, options.remoteHome, fullVersion)
  const held = async (): Promise<WhaledDeployResult> => {
    const { cleared, ...refusal } = await whaledActivationFenceRefusal(options, 'update')
    // Retry one cleared abandoned fence; repeated abandonment must surface to the caller.
    if (cleared && retryClearedFence) {
      return deployWhaled(
        {
          ...input,
          preRead: undefined,
          sameVersionFencedByCaller: undefined,
          target,
          localWhaledDir: options.localWhaledDir
        },
        false
      )
    }
    return { outcome: 'installed-not-activated', fullVersion, ...refusal }
  }
  // Refuse before upload, then re-read both admission inputs under fence.
  const preUploadRecord = options.preRead?.record ?? (await readWhaledActivationRecord(options))
  const censusRecord = options.censusRecord ?? preUploadRecord
  // An unanswered probe only skips this shortcut; lock acquisition still arbitrates.
  if (
    !options.preRead?.fenceOpen &&
    (await whaledActivationFenceExists(options).catch(() => false))
  ) {
    return held()
  }

  const installed = await installWhaledBundle(options, fullVersion, remoteDir)
  if (options.sameVersionFencedByCaller && preUploadRecord.active === fullVersion) {
    return { outcome: 'already-active', fullVersion }
  }

  const result = await logWhaledActivationOutcome(
    `update to ${fullVersion}`,
    () =>
      withWhaledActivationLock(
        options,
        (lock) =>
          activateInstalledWhaled({ ...options, censusRecord }, fullVersion, remoteDir, lock),
        held
      ),
    ['installed-and-activated', 'already-active']
  )
  return installed === 'uploaded' && result.outcome === 'installed-not-activated'
    ? { ...result, freshlyInstalled: true }
    : result
}
