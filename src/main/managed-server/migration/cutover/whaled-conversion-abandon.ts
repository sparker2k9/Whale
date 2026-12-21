/** Registered destinations must abort/prove empty, then unregister before fence release so later starts cannot reclaim the host. Never-registered destinations held nothing. */
import { removeManagedWhaledEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-whaled-store'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { KnownRuntimeEnvironment } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { closeWhaledManagedTunnel } from '../../lifecycle/whaled-managed-tunnel'
import {
  abortWhaledMigrationCutover,
  type WhaledMigrationAbortResult,
  type WhaledMigrationCutoverContext,
  type WhaledMigrationDestinationCatalog
} from './whaled-migration-cutover-coordinator'
import { findWhaledMigrationSourceCutoverForTarget } from '../../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import {
  releaseWhaledMigrationFence,
  releaseUndeployedMigrationFence
} from '../../../ssh/migration-source/whaled-migration-source-fence'

export async function abandonWhaledConversion(args: {
  userDataPath: string
  store: WhaledMigrationCutoverContext['store']
  claims: WhaledMigrationCutoverContext['claims']
  targetId: string
  destinationFor: (environment: KnownRuntimeEnvironment) => WhaledMigrationDestinationCatalog
}): Promise<WhaledMigrationAbortResult | 'none'> {
  const cutover = findWhaledMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Committed delta chains resolve only through the delta flow.
  if (!cutover || cutover.supersedesMigrationId) {
    return 'none'
  }
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  const environment = (await listEnvironments(args.userDataPath)).find(
    (entry) => entry.id === cutover.destinationEnvironmentId
  )
  if (!environment) {
    await releaseUndeployedMigrationFence({ ...args, isDestinationRegistered: isRegistered })
    return 'none'
  }
  const context = { ...args, destination: args.destinationFor(environment) }
  return abortWhaledMigrationCutover(context, cutover.migrationId, async (aborted) => {
    await closeWhaledManagedTunnel(environment.id).catch(() => undefined)
    await removeManagedWhaledEnvironment(args.userDataPath, environment.id)
    await releaseWhaledMigrationFence(context, aborted)
  })
}
