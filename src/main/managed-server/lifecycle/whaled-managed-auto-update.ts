import {
  planManagedWhaledAutoUpdate,
  type ManagedWhaledAutoUpdateSkip
} from './whaled-managed-update-decision'
import { WhaledCrashLoopError } from './whaled-managed-crash-loop'
import { materializeWhaledArtifact } from '../../whaled/artifact-slots/whaled-artifact-materializer'
import {
  WhaledArtifactsUnavailableError,
  WhaledHostUnsupportedError
} from '../../whaled/diagnostics/whaled-host-unavailable'
import { findIncompleteManagedWhaledMigration } from './whaled-managed-migration-status'
import { WHALED_ACTIVATION_FENCE_BUSY_CODE } from '../activation/whaled-activation-fence-hold'
import { resolveLinkedWhaledContext } from './whaled-managed-runtime-context'
import { runManagedWhaledUpdate } from './whaled-runtime-maintenance'
import { withManagedWhaledLifecycle } from './whaled-managed-lifecycle'
import type { WhaledUpdateDeferCode } from '../activation/whaled-update-plan'
import { readLocalFullVersion } from '../install/remote-versioned-install'

export type ManagedWhaledAutoUpdateOutcome =
  | { outcome: 'skipped'; reason: ManagedWhaledAutoUpdateSkip }
  | { outcome: 'updated'; activeVersion: string }
  | { outcome: 'deferred'; code: string; reason: string }
  /** Candidate rejection or update failure; consult host state before assuming the incumbent serves. */
  | { outcome: 'failed'; reason: string }

const WAITING_CODES: ReadonlySet<string> = new Set<
  WhaledUpdateDeferCode | typeof WHALED_ACTIVATION_FENCE_BUSY_CODE
>([
  WHALED_ACTIVATION_FENCE_BUSY_CODE,
  'whaled_update_terminals_running',
  'whaled_update_terminal_census_unavailable',
  'whaled_update_strands_live_terminals',
  'whaled_update_daemon_protocol_unverifiable',
  'whaled_update_ends_in_process_terminals',
  'whaled_update_chats_running',
  'whaled_update_chats_uncounted'
])

/** Temporary deferrals retry on later connects; interrupted activations require recovery. */
export function isWaitingWhaledUpdateDeferral(code: string): boolean {
  return WAITING_CODES.has(code)
}

export async function autoUpdateManagedWhaledEnvironment(
  userDataPath: string,
  args: {
    environmentId: string
    appVersion: string
    /** Read under the lifecycle lock to observe prior overlapping attempts. */
    failedBefore: () => boolean
    onUpdating: () => void
  }
): Promise<ManagedWhaledAutoUpdateOutcome> {
  return await withManagedWhaledLifecycle(userDataPath, args.environmentId, async (managed) => {
    // Restarting during migration would race cutover staging.
    if (findIncompleteManagedWhaledMigration(userDataPath, managed.environment.id)) {
      return { outcome: 'skipped', reason: 'migrating' }
    }
    const context = await resolveLinkedWhaledContext(managed.environment, managed.deployment)
    const candidateVersion = await bundledManagedWhaledVersion(context.serverTarget)
    const plan = planManagedWhaledAutoUpdate({
      record: context.activationRecord,
      candidateVersion,
      appVersion: args.appVersion,
      failedBefore: args.failedBefore()
    })
    if (plan.action === 'skip') {
      return { outcome: 'skipped', reason: plan.reason }
    }
    args.onUpdating()
    let lockedSkip: ManagedWhaledAutoUpdateSkip | null = null
    try {
      const result = await runManagedWhaledUpdate(userDataPath, managed, context, {
        // Another desktop may activate or stop a newer build during upload; recheck under the fence.
        admitRecord: (record) => {
          const locked = planManagedWhaledAutoUpdate({
            record,
            candidateVersion,
            appVersion: args.appVersion,
            failedBefore: false
          })
          if (locked.action === 'update') {
            return null
          }
          lockedSkip = locked.reason
          return `Auto-update skipped under the host fence: ${locked.reason}.`
        }
      })
      if (lockedSkip) {
        return { outcome: 'skipped', reason: lockedSkip }
      }
      if (result.outcome !== 'deferred') {
        return { outcome: 'updated', activeVersion: result.activeVersion }
      }
      return isWaitingWhaledUpdateDeferral(result.code)
        ? { outcome: 'deferred', code: result.code, reason: result.reason }
        : { outcome: 'failed', reason: result.reason }
    } catch (error) {
      // The host already runs this build; the brake's reason shows on its server status instead.
      if (error instanceof WhaledCrashLoopError) {
        return { outcome: 'skipped', reason: 'current' }
      }
      return { outcome: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
  })
}

type WhaledTarget = Parameters<typeof materializeWhaledArtifact>[0]

// Packaged templates cannot change during this session; avoid repeated hashing.
const bundledVersions = new Map<WhaledTarget, Promise<string | null>>()

/** This build's whaled version for `target`; null when the build bundles none for it. */
export function bundledManagedWhaledVersion(target: WhaledTarget): Promise<string | null> {
  let version = bundledVersions.get(target)
  if (!version) {
    version = materializeWhaledArtifact(target).then(readLocalFullVersion, (error: unknown) => {
      if (
        error instanceof WhaledHostUnsupportedError ||
        error instanceof WhaledArtifactsUnavailableError
      ) {
        return null
      }
      throw error
    })
    // A transient local failure must not stick for the session.
    version.catch(() => bundledVersions.delete(target))
    bundledVersions.set(target, version)
  }
  return version
}
