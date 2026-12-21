/** Release conversion setups stranded before staging by refused SSH forwarding. Stop any activated slot, unregister, then use undeployed-fence release; source rows remain intact for retry. */
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { removeManagedWhaledEnvironment } from '../../../../shared/remote-runtime/host-store/runtime-environment-managed-whaled-store'
import { findWhaledMigrationSourceCutoverForTarget } from '../../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import { releaseUndeployedMigrationFence } from '../../../ssh/migration-source/whaled-migration-source-fence'
import { closeWhaledManagedTunnel } from '../../lifecycle/whaled-managed-tunnel'
import type { SshTargetWhaledClaims } from '../../../ssh/targets/ssh-target-whaled-claims'
import { withWhaledActivationLock } from '../../activation/whaled-activation-lock'
import { withDeactivatedVersionCommitted } from '../../activation/whaled-activation-record'
import {
  readWhaledActivationRecord,
  writeWhaledActivationRecord
} from '../../activation/whaled-activation-record-store'
import { managedWhaledSlot } from '../../lifecycle/whaled-managed-runtime-context'
import { resolveWhaledRemoteContext } from '../../install/whaled-remote-context'
import { whaledStopFreedTheHost } from '../../install/whaled-remote-process-control'
import { whaledSlotDir, stopWhaledSlot } from '../../activation/whaled-recovery-slot'

import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../../ssh/targets/ssh-target-registry'
import { errorMessage } from '../../../../shared/errors/error-message'

export async function releaseUnreachableWhaledSetup(args: {
  userDataPath: string
  claims: SshTargetWhaledClaims
  targetId: string
  signal?: AbortSignal
}): Promise<void> {
  const cutover = findWhaledMigrationSourceCutoverForTarget(args.userDataPath, args.targetId)
  // Staged/committed destinations require their own evidence before release.
  if (cutover?.phase !== 'source-fenced') {
    return
  }
  const environmentId = cutover.destinationEnvironmentId
  await closeWhaledManagedTunnel(environmentId).catch(() => undefined)
  await stopStrandedWhaled(args.targetId, args.signal).catch((error: unknown) => {
    console.warn(`[whaled] Could not stop the unreachable setup's server: ${errorMessage(error)}`)
  })
  const isRegistered = async (id: string): Promise<boolean> =>
    (await listEnvironments(args.userDataPath)).some((entry) => entry.id === id)
  // Unregister first so an interrupted release leaves a recoverable undeployed fence.
  if (await isRegistered(environmentId)) {
    await removeManagedWhaledEnvironment(args.userDataPath, environmentId)
  }
  await releaseUndeployedMigrationFence({
    userDataPath: args.userDataPath,
    claims: args.claims,
    targetId: args.targetId,
    isDestinationRegistered: isRegistered,
    signal: args.signal
  })
}

/** Clear active only after proven slot exit; daemon terminals may outlive it. */
async function stopStrandedWhaled(targetId: string, signal?: AbortSignal): Promise<void> {
  const target = getSshTargetRegistryStore()?.getTarget(targetId)
  const connectionManager = getSshConnectionManager()
  if (!target || !connectionManager) {
    return
  }
  const context = await resolveWhaledRemoteContext(
    target,
    await connectionManager.connect(target),
    signal
  )
  if (!context.activationRecord.active) {
    return
  }
  // Port is irrelevant because this recovery never launches a slot.
  const slot = managedWhaledSlot(context, 0, signal)
  await withWhaledActivationLock(
    slot,
    async () => {
      const record = await readWhaledActivationRecord(slot)
      if (!record.active) {
        return
      }
      const stopped = await stopWhaledSlot(slot, whaledSlotDir(slot, record.active), false)
      if (whaledStopFreedTheHost(stopped)) {
        await writeWhaledActivationRecord(slot, withDeactivatedVersionCommitted(record))
      }
    },
    () => undefined
  )
}
