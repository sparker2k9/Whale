import type { WhaledManagedRuntimeStatus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import type { WhaledActivationTransaction } from '../activation/whaled-activation-transaction'
import { readWhaledActivationTransaction } from '../activation/whaled-activation-transaction-store'
import {
  requireManagedWhaledEnvironment,
  resolveLinkedWhaledContext
} from './whaled-managed-runtime-context'
import { currentManagedWhaledUpdateDeferral } from './whaled-managed-update-deferrals'
import { findIncompleteManagedWhaledMigration } from './whaled-managed-migration-status'
import { collectManagedTerminalCensus } from './whaled-terminal-census-client'
import { UNVERIFIABLE_WHALED_TERMINAL_CENSUS } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { bundledManagedWhaledVersion } from './whaled-managed-auto-update'
import { availableManagedWhaledUpdate } from './whaled-managed-update-decision'

/** Read host records without repairing them. */
export async function getManagedWhaledRuntimeStatus(
  userDataPath: string,
  selector: string,
  signal?: AbortSignal,
  options: { terminalCensus?: boolean } = {}
): Promise<WhaledManagedRuntimeStatus> {
  const { environment, deployment } = await requireManagedWhaledEnvironment(userDataPath, selector)
  const { status, record, serverTarget } = await runTargetLifecycle(
    deployment.sshTargetId,
    async () => {
      const context = await resolveLinkedWhaledContext(environment, deployment, signal)
      const record = context.activationRecord
      const transaction = await readWhaledActivationTransaction({
        conn: context.connection,
        host: context.host,
        remoteHome: context.remoteHome,
        signal
      })
      const status: WhaledManagedRuntimeStatus = {
        environmentId: environment.id,
        sshTargetId: context.target.id,
        activeVersion: record.active,
        activeAppVersion: record.active ? (record.activeAppVersion ?? null) : null,
        previousVersion: record.previous,
        activatedAt: record.activatedAt,
        rollbackAvailable: Boolean(record.previous && record.snapshot),
        recovery: transaction ? managedRecoveryStatus(transaction) : null,
        terminals:
          options.terminalCensus === false
            ? UNVERIFIABLE_WHALED_TERMINAL_CENSUS
            : await collectManagedTerminalCensus(userDataPath, environment, record),
        migration: migrationStatus(userDataPath, environment.id),
        deferredUpdate: currentManagedWhaledUpdateDeferral(environment.id, record)
      }
      return { status, record, serverTarget: context.serverTarget }
    }
  )
  // Outside the host queue: hashing the local template must not hold up host actions.
  // A local template fault hides only the offer, never the host's status.
  const candidateVersion = await bundledManagedWhaledVersion(serverTarget).catch(() => null)
  return {
    ...status,
    availableUpdate: availableManagedWhaledUpdate({
      record,
      candidateVersion,
      appVersion: getAppEnvironment().getVersion(),
      deferredCandidateVersion: status.deferredUpdate?.candidateVersion ?? null
    })
  }
}

function managedRecoveryStatus(
  transaction: WhaledActivationTransaction
): NonNullable<WhaledManagedRuntimeStatus['recovery']> {
  switch (transaction.operation) {
    case 'activate':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.candidateVersion,
        startedAt: transaction.startedAt
      }
    case 'rollback':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.targetVersion,
        startedAt: transaction.startedAt
      }
    case 'decommission':
      return {
        operation: transaction.operation,
        phase: transaction.phase,
        version: transaction.activeVersion,
        startedAt: transaction.startedAt
      }
  }
}

function migrationStatus(
  userDataPath: string,
  environmentId: string
): WhaledManagedRuntimeStatus['migration'] {
  const migration = findIncompleteManagedWhaledMigration(userDataPath, environmentId)
  return migration
    ? { migrationId: migration.migrationId, phase: migration.phase, startedAt: migration.startedAt }
    : null
}
