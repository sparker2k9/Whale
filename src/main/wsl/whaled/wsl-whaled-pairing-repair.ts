/** Use the managed SSH repair gate for refused WSL enrollment: serialize, cap attempts and require the pinned host key. Read new offers inside the local distro. */
import { resolveEnvironment } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import {
  findWslHostDeployment,
  refreshWslHostPairing
} from '../../../shared/remote-runtime/host-store/runtime-environment-wsl-host-store'
import type { KnownRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { readActiveManagedWhaledReadiness } from '../../managed-server/lifecycle/whaled-managed-bound-port'
import {
  ManagedWhaledPairingRepairs,
  type ManagedWhaledPairingRepairDeps
} from '../../managed-server/lifecycle/whaled-managed-pairing-repair'

import { WhaledManagedPairingRepairFailedError } from '../../managed-server/lifecycle/whaled-managed-pairing-repair-failure'
import { notifyManagedWhaledPairingRepaired } from '../../managed-server/lifecycle/whaled-managed-pairing-repaired-listener'
import type { WslWhaledHostTarget } from './wsl-whaled-host-target'
import {
  type WslWhaledHostTransport,
  createWslWhaledHostTransport
} from './wsl-whaled-host-transport'
import type { WslWhaledPairingRecovery } from './wsl-whaled-pairing-identity'
import {
  assertBackgroundStillRunning,
  assertNoBackgroundStopAtSpawn,
  isBackgroundFenced,
  proveBackgroundRunningNow
} from './wsl-whaled-background-stop-fences'

type WslWhaledHostAccess = { target: WslWhaledHostTarget; connection: WslWhaledHostTransport }

export function liveWslWhaledPairingRepairDeps(
  userDataPath: string
): ManagedWhaledPairingRepairDeps<WslWhaledHostAccess> {
  const record = async (environmentId: string) => {
    const found = await findWslHostDeployment(userDataPath, environmentId)
    if (!found) {
      throw new WhaledManagedPairingRepairFailedError('this server is not a WSL host')
    }
    return found
  }
  return {
    resolve: async (environmentId) => await resolveEnvironment(userDataPath, environmentId),
    connect: async (environment: KnownRuntimeEnvironment) => {
      const target: WslWhaledHostTarget = {
        kind: 'wsl',
        id: environment.id,
        distro: (await record(environment.id)).distro,
        label: environment.name
      }
      // A no-boot connect's repair runs after its deploy, under its still-held stop fence (E9). A
      // terminate nothing has reported yet leaves no note or mark, so each wsl.exe (a loop's too)
      // first proves the distro runs: a live loop's answer, else a running list.
      const connection = createWslWhaledHostTransport({ target })
      if (isBackgroundFenced(target.distro)) {
        connection.gateSpawns(
          () => assertNoBackgroundStopAtSpawn(target.distro),
          (requestedAt) => proveBackgroundRunningNow(target.distro, requestedAt)
        )
      }
      return { target, connection }
    },
    readReadiness: async (access) => {
      try {
        // A dial the terminate killed may precede this repair: a background one re-proves first.
        await assertBackgroundStillRunning(access.target.distro)
        return await readActiveManagedWhaledReadiness(access)
      } finally {
        access.connection.dispose()
      }
    },
    ports: async (environment) => {
      const found = await findWslHostDeployment(userDataPath, environment.id)
      return found ? { localPort: found.localPort, remotePort: found.remotePort } : null
    },
    refresh: async (environmentId, pairingCode) => {
      const { localPort, remotePort } = await record(environmentId)
      return (
        await refreshWslHostPairing(userDataPath, environmentId, {
          pairingCode,
          localPort,
          remotePort
        })
      ).environment
    },
    repaired: notifyManagedWhaledPairingRepaired,
    now: Date.now
  }
}

/** One gate per desktop, so the cap and a standing failure hold across every WSL connect. */
export function createWslWhaledPairingRecovery(
  userDataPath: string,
  deps: ManagedWhaledPairingRepairDeps<WslWhaledHostAccess> = liveWslWhaledPairingRepairDeps(
    userDataPath
  )
): Omit<WslWhaledPairingRecovery, 'environmentId'> {
  return { repairs: new ManagedWhaledPairingRepairs(deps), resolve: deps.resolve }
}
