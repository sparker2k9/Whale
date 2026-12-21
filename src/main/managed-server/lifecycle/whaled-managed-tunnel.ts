import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import { probeManagedWhaledTunnel } from './whaled-managed-tunnel-resume'
import { ensureManagedWhaledServing } from './whaled-managed-serving'
import {
  noteManagedWhaledTunnelsLoaded,
  onForgetManagedWhaledAutomaticFailures
} from './whaled-managed-loaded-state'
import { WhaledManagedTunnelManager } from './whaled-managed-tunnel-manager'
import { buildOnBindableLocalPort } from './whaled-managed-tunnel-local-port'
import { getRemoteRuntimeSharedControlAnsweredAt } from '../../ipc/runtime-environments/connections/runtime-environment-shared-control-answers'
import {
  getSshConnectionManager,
  getSshTargetRegistryStore
} from '../../ssh/targets/ssh-target-registry'
import {
  MANAGED_WHALED_TUNNEL_TARGETING,
  type WhaledTunnelStartChecks
} from './whaled-managed-tunnel-target'
import {
  liveManagedWhaledPairingRepairDeps,
  ManagedWhaledPairingRepairs,
  pairingRevisionOf
} from './whaled-managed-pairing-repair'
import {
  buildWithPairingRepair,
  type ManagedWhaledPairingRecovery
} from './whaled-managed-tunnel-pairing-recovery'

const managedTunnels = new WhaledManagedTunnelManager({
  getConnectionManager: getSshConnectionManager,
  getTargetStore: getSshTargetRegistryStore,
  targeting: MANAGED_WHALED_TUNNEL_TARGETING,
  ensureServing: (input) =>
    ensureManagedWhaledServing({
      ...input,
      probe: probeManagedWhaledTunnel,
      answeredAt: getRemoteRuntimeSharedControlAnsweredAt
    })
})

const pairingRepairs = new Map<string, ManagedWhaledPairingRepairs>()

function pairingRecovery(userDataPath: string): ManagedWhaledPairingRecovery {
  let repairs = pairingRepairs.get(userDataPath)
  if (!repairs) {
    repairs = new ManagedWhaledPairingRepairs(liveManagedWhaledPairingRepairDeps(userDataPath))
    pairingRepairs.set(userDataPath, repairs)
  }
  return {
    resolve: async (environmentId) => await resolveEnvironment(userDataPath, environmentId),
    repairs,
    ensure: (environment) =>
      managedTunnels.ensure(
        environment,
        async () => await resolveEnvironmentOrNull(userDataPath, environment.id)
      )
  }
}

/** Return stored credentials: tunnel repair may have replaced the pairing. */
export async function ensureWhaledManagedTunnel(
  userDataPath: string,
  selector: string
): Promise<KnownRuntimeEnvironment> {
  const { id } = await resolveEnvironment(userDataPath, selector)
  await buildOnBindableLocalPort(userDataPath, id, () =>
    buildWithPairingRepair(pairingRecovery(userDataPath), id, (environment) =>
      managedTunnels.ensure(
        environment,
        async () => await resolveEnvironmentOrNull(userDataPath, id)
      )
    )
  )
  return await resolveEnvironment(userDataPath, id)
}

export async function rebuildWhaledManagedTunnel(
  userDataPath: string,
  selector: string
): Promise<'built' | 'repaired'> {
  const { id } = await resolveEnvironment(userDataPath, selector)
  return buildOnBindableLocalPort(userDataPath, id, () =>
    buildWithPairingRepair(pairingRecovery(userDataPath), id, (environment) =>
      managedTunnels.rebuild(
        environment,
        async () => await resolveEnvironmentOrNull(userDataPath, id)
      )
    )
  )
}

/** Reprove pinned-server refusal before repair; foreign servers must fail identity validation. */
export function recoverRefusedManagedWhaledPairing(
  userDataPath: string,
  environmentId: string
): Promise<'built' | 'repaired'> {
  return rebuildWhaledManagedTunnel(userDataPath, environmentId)
}

/** Ignore failures belonging to older pairing revisions. */
export async function managedWhaledPairingFailureStands(
  userDataPath: string,
  environmentId: string
): Promise<boolean> {
  const environment = await resolveEnvironmentOrNull(userDataPath, environmentId)
  return (
    environment !== null &&
    (pairingRepairs
      .get(userDataPath)
      ?.standingFailure(environmentId, pairingRevisionOf(environment)) ?? null) !== null
  )
}

onForgetManagedWhaledAutomaticFailures((userDataPath, environmentId) =>
  pairingRepairs.get(userDataPath)?.forgetFailures(environmentId)
)

async function resolveEnvironmentOrNull(userDataPath: string, id: string) {
  try {
    return await resolveEnvironment(userDataPath, id)
  } catch {
    return null
  }
}

export function verifyManagedTunnelServing(environment: KnownRuntimeEnvironment) {
  return managedTunnels.verifyServing(environment)
}

export function disposeWhaledManagedTunnels(): void {
  managedTunnels.dispose()
}

// System SSH forwards have independent processes and can outlive Whale.
export function shutdownWhaledManagedTunnels(): Promise<void> {
  return managedTunnels.shutdown()
}

export function recoverWhaledManagedTunnelsAfterHostResume(
  userDataPath: string,
  options: { attempts: number; timeoutMs: number }
): Promise<void> {
  return managedTunnels.recoverAfterHostResume({
    ...options,
    resolveEnvironment: async (environmentId) =>
      await resolveEnvironmentOrNull(userDataPath, environmentId)
  })
}

noteManagedWhaledTunnelsLoaded({
  shutdown: shutdownWhaledManagedTunnels,
  close: (environmentId) => closeWhaledManagedTunnel(environmentId),
  recoverAfterHostResume: recoverWhaledManagedTunnelsAfterHostResume
})

export function startWhaledManagedTunnel(
  environmentId: string,
  target: SshTarget,
  connection: SshConnection,
  remotePort: number,
  checks?: WhaledTunnelStartChecks
): Promise<number> {
  return managedTunnels.start(environmentId, target, connection, remotePort, checks)
}

export function closeWhaledManagedTunnel(environmentId: string): Promise<void> {
  return managedTunnels.close(environmentId)
}

export function closeWhaledManagedTunnelsForTarget(targetId: string): Promise<void> {
  return managedTunnels.closeTarget(targetId)
}
