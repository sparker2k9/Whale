import {
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'

import type { WhaledManagedRollbackResult } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { probeActiveWhaledReadiness } from '../activation/whaled-active-readiness'
import { CURRENT_WHALED_DAEMON_PROTOCOL } from '../activation/whaled-daemon-protocol-crossing'
import {
  managedWhaledInstallDir,
  managedWhaledSlot,
  resolveLinkedWhaledContext
} from './whaled-managed-runtime-context'

import { readRemoteWhaledBuildHash } from '../install/whaled-remote-build-hash'
import { rollbackWhaled } from '../install/whaled-remote-rollback'
import { collectManagedTerminalCensus } from './whaled-terminal-census-client'
import { updateTerminalCounts } from '../activation/whaled-fenced-stop'
import { rollbackLiveChatRefusal } from './whaled-rollback-admission'
import { findIncompleteManagedWhaledMigration } from './whaled-managed-migration-status'
import { latestWhaledMigrationInto } from '../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-rollback-mark'
import { refreshMaintainedWhaledPairing } from './whaled-maintenance-pairing-refresh'

import {
  type LifecycleArgs,
  withManagedWhaledLifecycle,
  followLaunchedServerPort
} from './whaled-managed-lifecycle'

export async function rollbackManagedWhaledEnvironment(
  userDataPath: string,
  args: LifecycleArgs
): Promise<WhaledManagedRollbackResult> {
  return await withManagedWhaledLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedWhaledContext(environment, deployment, args.signal)
      const record = context.activationRecord
      const target = record.previous
      if (!target) {
        return {
          outcome: 'refused',
          code: 'whaled_rollback_no_target',
          reason: 'This server has no previous version to roll back to.'
        }
      }
      const crossing = migrationRollbackRefusal(userDataPath, environment, record.activatedAt)
      if (crossing) {
        return crossing
      }
      const slot = managedWhaledSlot(context, deployment.remotePort, args.signal)
      const targetDir = managedWhaledInstallDir(context, target)
      const { countFirst, ...recount } = updateTerminalCounts((options) =>
        collectManagedTerminalCensus(userDataPath, environment, record, undefined, options)
      )
      // Recount under lock before rollback stop; this initial census closes no admission.
      const census = await countFirst()
      const chats = rollbackLiveChatRefusal(census)
      if (chats) {
        return chats
      }
      // Require idle because this client cannot prove the older build's daemon protocol attaches to live terminals.
      if (census.liveSessions !== 0) {
        return {
          outcome: 'refused',
          code:
            census.liveSessions === null
              ? 'whaled_rollback_census_unavailable'
              : 'whaled_rollback_terminals_running',
          reason:
            census.liveSessions === null
              ? 'The server could not count its terminals and kept chats. Retry when it answers.'
              : 'Close any terminals or kept chats on this server before rolling it back.'
        }
      }
      const targetBuildHash = await readRemoteWhaledBuildHash(slot, targetDir)
      const result = await rollbackWhaled({
        ...slot,
        record,
        census,
        ...recount,
        targetBuildHash,
        targetDaemonProtocol: CURRENT_WHALED_DAEMON_PROTOCOL
      })
      if (result.outcome !== 'rolled-back') {
        return result
      }
      const readiness = await probeActiveWhaledReadiness(
        { ...slot, remoteInstallDir: targetDir },
        { buildHash: targetBuildHash, fullVersion: result.target }
      )
      const updated = await refreshMaintainedWhaledPairing(userDataPath, environment.id, readiness)
      await followLaunchedServerPort(userDataPath, environment.id)
      return {
        outcome: 'rolled-back',
        environment: redactRuntimeEnvironment(updated),
        activeVersion: result.target,
        discarded: result.discarded
      }
    }
  )
}

/** A post-activation migration is absent from the rollback snapshot; restoring it would discard imported state. */
function migrationRollbackRefusal(
  userDataPath: string,
  environment: KnownRuntimeEnvironment,
  activatedAt: string | null
): WhaledManagedRollbackResult | null {
  if (findIncompleteManagedWhaledMigration(userDataPath, environment.id)) {
    return {
      outcome: 'refused',
      code: 'whaled_rollback_migration_in_progress',
      reason: 'A migration into this server is still running. Finish it before rolling back.'
    }
  }
  const migratedAt = latestWhaledMigrationInto(userDataPath, environment)
  if (migratedAt && (activatedAt === null || Date.parse(activatedAt) < Date.parse(migratedAt))) {
    return {
      outcome: 'refused',
      code: 'whaled_rollback_crosses_migration',
      reason:
        "The previous version's state predates the projects migrated onto this server; " +
        'rolling back would lose them. Deploy forward instead.'
    }
  }
  return null
}
