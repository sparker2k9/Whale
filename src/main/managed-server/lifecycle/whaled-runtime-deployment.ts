// Target claims preserve environment identity so interrupted deploys resume the same registration.
import { whaledRecoveryRefusalError } from '../activation/whaled-launch-blocked'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { randomUUID } from 'node:crypto'
import { assertRuntimeEnvironmentNotReconciling } from '../../../shared/remote-runtime/host-catalog/runtime-environment-reconciliation-record'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { addManagedWhaledEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-managed-whaled-store'
import {
  getWhaledSshDeployment,
  redactRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import {
  WHALED_MANAGED_REMOTE_PORT,
  type WhaledManagedDeferral,
  type WhaledManagedDeployResult
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { getManagedWhaledFenceEnvironmentId } from '../../../shared/remote-runtime/ssh/managed-whaled-ssh-owner'
import { runTargetLifecycle } from '../../ipc/ssh/ssh-target-lifecycle-queue'
import { materializeWhaledArtifact } from '../../whaled/artifact-slots/whaled-artifact-materializer'
import {
  closeWhaledManagedTunnel,
  ensureWhaledManagedTunnel,
  startWhaledManagedTunnel
} from './whaled-managed-tunnel'
import { recoverInterruptedWhaledActivation } from '../activation/whaled-activation-recovery'
import { wakeAlreadyActiveWhaled } from './whaled-already-active-wake'
import { readWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import {
  resolveWhaledRemoteContext,
  type WhaledRemoteContext
} from '../install/whaled-remote-context'
import { deployWhaled } from '../install/whaled-remote-deploy'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import {
  adoptRunningWhaledVersion,
  type WhaledRunningAdoption
} from '../activation/whaled-running-version-adoption'
import { readLocalFullVersion } from '../install/remote-versioned-install'

import { WHALED_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/whaled-installed-activation'
import { pruneManagedWhaledVersions } from './whaled-managed-version-gc'
import { tunneledWhaledPairingCode } from './whaled-tunneled-pairing'
import { resolveWhaledMigrationFence } from '../../ssh/migration-source/whaled-migration-source-fence'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { findCollidingEnvironmentName } from '../../../shared/remote-runtime/host-catalog/runtime-environment-name-collision'
import { deployedWhaledTunnelChecks } from './whaled-managed-tunnel-identity'
import {
  isForceableWhaledDeferral,
  managedWhaledDeployPolicy,
  managedWhaledSlot,
  probeManagedWhaledReadiness,
  requireManagedWhaledInfrastructure
} from './whaled-managed-runtime-context'

export async function createManagedWhaledEnvironment(
  userDataPath: string,
  args: {
    name: string
    sshTargetId: string
    force?: boolean
    signal?: AbortSignal
    migration?: boolean
  }
): Promise<WhaledManagedDeployResult> {
  return runTargetLifecycle(args.sshTargetId, async () => {
    const { connectionManager, targetStore, claims } = requireManagedWhaledInfrastructure()
    const environmentId =
      getManagedWhaledFenceEnvironmentId(targetStore.getTarget(args.sshTargetId)) ?? randomUUID()
    // Duplicate/name checks before an add: a crash-zeroed list (#18766) must read as empty here.
    const environments = await listEnvironments(userDataPath, { recoverBlankStore: true })
    const registered = environments.find((entry) => entry.id === environmentId)
    if (registered) {
      assertRuntimeEnvironmentNotReconciling(registered)
      if (getWhaledSshDeployment(registered)?.sshTargetId !== args.sshTargetId) {
        throw new Error('The SSH target is owned by a server that is not deployed on it.')
      }
    }
    const namesake = findCollidingEnvironmentName(
      environments.filter((entry) => entry.id !== environmentId),
      args.name
    )
    if (namesake) {
      throw new Error(`A server named "${namesake.name}" already exists.`)
    }
    const current = targetStore.getTarget(args.sshTargetId)
    if (args.migration) {
      assertMigrationFence(userDataPath, current, environmentId, args.name)
    }
    const claimed = claims.claim(args.sshTargetId, environmentId, {
      ...(args.migration ? {} : { deployName: args.name }),
      ownerRecorded:
        Boolean(args.migration) || Boolean(current?.whaledProvisioning) || Boolean(registered)
    })
    await claims.flush(args.signal)
    const targetGeneration = claimed.generation
    if (targetGeneration === undefined) {
      throw new Error(
        'The SSH registration for this host’s Whale server has no durable generation.'
      )
    }
    if (
      registered &&
      getWhaledSshDeployment(registered)?.sshTargetGeneration !== targetGeneration
    ) {
      throw new Error('The saved Whale server for this host has a stale SSH target generation.')
    }
    let environmentRegistered = false
    try {
      const connection = await connectionManager.connect(claimed)
      let context = await resolveWhaledRemoteContext(claimed, connection, args.signal)
      const slot = managedWhaledSlot(context, WHALED_MANAGED_REMOTE_PORT, args.signal)
      const recovery = await recoverInterruptedWhaledActivation(slot)
      if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
        // A guard refusal keeps its verdict, so a lasting one ends the retry ladder.
        throw whaledRecoveryRefusalError(recovery)
      }
      if (recovery.outcome === 'recovered') {
        context = { ...context, activationRecord: await readWhaledActivationRecord(slot) }
      }
      if (registered) {
        environmentRegistered = true
        const current = await ensureWhaledManagedTunnel(userDataPath, registered.id)
        const activeVersion = context.activationRecord.active
        if (!activeVersion) {
          throw new Error('This host’s Whale server has no active runtime version.')
        }
        return {
          outcome: 'already-current',
          environment: redactRuntimeEnvironment(current),
          activeVersion
        }
      }
      const localWhaledDir = await materializeWhaledArtifact(context.serverTarget, {
        signal: args.signal
      })
      // Adopt before upload: only the paired incumbent can count terminals; redeploy would defer.
      const localVersion = readLocalFullVersion(localWhaledDir)
      const adopted = args.force
        ? null
        : await adoptRunningWhaledVersion(slot, context.activationRecord, localVersion)
      const { active } = context.activationRecord
      if (!adopted && !args.force && active && active !== localVersion) {
        // Wake may observe a peer's changed record; census admission must use that same record.
        context = { ...context, activationRecord: await readWhaledActivationRecord(slot) }
      }
      const serving: DeployedWhaled | WhaledManagedDeferral =
        adopted ??
        (await deployOwnWhaled(context, { ...slot, conn: connection }, localWhaledDir, args))
      if ('outcome' in serving) {
        return serving
      }
      // Read the bound port: the preferred port may belong to another host process.
      const tunnel = deployedWhaledTunnelChecks(serving.readiness, serving.reprobe)
      const localPort = await startWhaledManagedTunnel(
        environmentId,
        claimed,
        connection,
        tunnel.remotePort,
        { ...tunnel, preferredPort: WHALED_MANAGED_REMOTE_PORT }
      )
      const environment = await addManagedWhaledEnvironment(userDataPath, {
        id: environmentId,
        name: args.name,
        pairingCode: tunneledWhaledPairingCode(tunnel.readiness(), localPort),
        whaledDeployment: {
          sshTargetId: claimed.id,
          sshTargetGeneration: targetGeneration,
          localPort,
          remotePort: WHALED_MANAGED_REMOTE_PORT
        }
      })
      environmentRegistered = true
      return {
        outcome: serving.created ? 'created' : 'already-current',
        environment: redactRuntimeEnvironment(environment),
        activeVersion: serving.version
      }
    } finally {
      if (!environmentRegistered) {
        await closeWhaledManagedTunnel(environmentId).catch(() => undefined)
      }
    }
  })
}

type DeployedWhaled = WhaledRunningAdoption & { created?: true }

async function deployOwnWhaled(
  context: WhaledRemoteContext<SshTarget>,
  slot: ReturnType<typeof managedWhaledSlot>,
  localWhaledDir: string,
  args: { force?: boolean; signal?: AbortSignal }
): Promise<DeployedWhaled | WhaledManagedDeferral> {
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this deploy.
  const hold = await holdWslForSshUpgrade(context, args.signal)
  try {
    return await deployHeldWhaled(context, slot, localWhaledDir, args)
  } finally {
    hold?.release()
  }
}

async function deployHeldWhaled(
  context: WhaledRemoteContext<SshTarget>,
  slot: ReturnType<typeof managedWhaledSlot>,
  localWhaledDir: string,
  args: { force?: boolean; signal?: AbortSignal }
): Promise<DeployedWhaled | WhaledManagedDeferral> {
  const appVersion = getAppEnvironment().getVersion()
  const deployResult = await deployWhaled({
    ...slot,
    localWhaledDir,
    target: context.serverTarget,
    ...managedWhaledDeployPolicy(context, appVersion, args.force ? 'force' : 'connect'),
    force: args.force,
    appVersion
  })
  if (deployResult.outcome === 'installed-not-activated') {
    return {
      outcome: 'deferred',
      candidateVersion: deployResult.fullVersion,
      code: deployResult.code,
      reason: deployResult.reason,
      ...(deployResult.liveTerminals !== undefined
        ? { liveTerminals: deployResult.liveTerminals }
        : {}),
      forceable:
        isForceableWhaledDeferral(deployResult) ||
        deployResult.code === WHALED_ACTIVATION_POLICY_REFUSED_CODE
    }
  }
  if (deployResult.outcome === 'already-active') {
    await wakeAlreadyActiveWhaled(slot)
  }
  const reprobe = () =>
    probeManagedWhaledReadiness(context, localWhaledDir, deployResult.fullVersion, args.signal)
  const readiness = await reprobe()
  await pruneManagedWhaledVersions({
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployResult.fullVersion,
    readiness
  })
  return {
    version: deployResult.fullVersion,
    readiness,
    reprobe,
    ...(deployResult.outcome === 'already-active' ? {} : { created: true as const })
  }
}

function assertMigrationFence(
  userDataPath: string,
  target: SshTarget | undefined,
  environmentId: string,
  name: string
): void {
  const fence = target ? resolveWhaledMigrationFence(userDataPath, target) : null
  if (
    fence?.state !== 'fenced' ||
    fence.cutover.destinationEnvironmentId !== environmentId ||
    fence.cutover.destinationName !== name
  ) {
    throw new Error('whaled_migration_fence_required')
  }
}
