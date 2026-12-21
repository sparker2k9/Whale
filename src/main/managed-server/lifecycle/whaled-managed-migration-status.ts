import {
  isRetainedWhaledMigrationSourceCutover,
  type WhaledMigrationSourceCutover
} from '../../../shared/whaled-migration/whaled-migration-source-cutover'
import {
  getWhaledSshDeployment,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { listWhaledMigrationSourceCutovers } from '../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'

type WhaledManagedPendingMigration = {
  migrationId: string
  environmentId: string
  name: string
  sshTargetId: string
  phase: WhaledMigrationSourceCutover['phase']
  startedAt: string
}

/** Unreadable journals must not look like absent migrations. */
export function listPendingManagedWhaledMigrations(
  userDataPath: string
): WhaledManagedPendingMigration[] {
  return (
    listWhaledMigrationSourceCutovers(userDataPath)
      // Committed/retained journals preserve downgrade recovery, not pending migration work.
      .filter(
        (cutover) =>
          cutover.phase !== 'source-retired' && !isRetainedWhaledMigrationSourceCutover(cutover)
      )
      .map((cutover) => ({
        migrationId: cutover.migrationId,
        environmentId: cutover.destinationEnvironmentId,
        name: cutover.destinationName,
        sshTargetId: cutover.sshTargetId,
        phase: cutover.phase,
        startedAt: cutover.startedAt
      }))
  )
}

export function findIncompleteManagedWhaledMigration(
  userDataPath: string,
  environmentId: string
): WhaledManagedPendingMigration | null {
  return (
    listPendingManagedWhaledMigrations(userDataPath).find(
      (migration) => migration.environmentId === environmentId
    ) ?? null
  )
}

export function environmentMatchesManagedWhaledCutover(
  environment: KnownRuntimeEnvironment,
  cutover: WhaledMigrationSourceCutover
): boolean {
  const deployment = getWhaledSshDeployment(environment)
  return (
    environment.id === cutover.destinationEnvironmentId &&
    environment.name === cutover.destinationName &&
    deployment?.sshTargetId === cutover.sshTargetId &&
    deployment.sshTargetGeneration === cutover.sshTargetGeneration
  )
}
