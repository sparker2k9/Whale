/** C7 supplies visible demand; these production probes serve the WSL liveness supervisor. */
import {
  probeThenWatchWslWhaledBridges,
  type WslWhaledBridgeActivity
} from './wsl-whaled-bridge-activity'
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import {
  type WhaledTerminalCensus,
  UNVERIFIABLE_WHALED_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import { requestWhaledTerminalCensus } from '../../managed-server/lifecycle/whaled-terminal-census-client'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import {
  deferUntilWslDistroRunning,
  readSettledConfirmedRunningWslDistros
} from '../discovery/wsl-background-distro-gate'
import { readWslWhaledLivenessRunning } from './wsl-whaled-liveness-running-read'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import { readWslGuestIdentity } from '../execution/wsl-guest-process-identity'
import type { WslWhaledConnection } from './wsl-whaled-connection-types'
import type { WslWhaledConnectionManager } from './wsl-whaled-connection'
import { defaultWslWhaledEnvironmentId } from './wsl-whaled-deploy'
import { requireConfirmedRunning } from './wsl-whaled-connection-errors'
import { WslWhaledLivenessSupervisor } from './wsl-whaled-liveness-supervisor'
import { withStopFencedWslLivenessTransport } from './wsl-whaled-liveness-transport'
import { assertBackgroundStillRunning } from './wsl-whaled-background-stop-fences'
import { openWslWhaledWatch, unverifiableWslWhaledWatch } from './wsl-whaled-watch'
import { isWslHostIdleStopped } from '../host-lifecycle/wsl-host-idle-stop'

function targetFor(distro: string, environmentId = defaultWslWhaledEnvironmentId(distro)) {
  return { kind: 'wsl' as const, id: environmentId, distro, label: distro }
}

/** Every session counts (activation time 0): liveness asks how many survived, not how new. */
function collectWslWhaledCensus(connection: WslWhaledConnection): Promise<WhaledTerminalCensus> {
  const offer = parsePairingCode(connection.pairingOffer)
  return offer
    ? requestWhaledTerminalCensus(pairedRuntimeConnectionFromOffer(offer), 0)
    : Promise.resolve(UNVERIFIABLE_WHALED_TERMINAL_CENSUS)
}

export function createWslWhaledLivenessSupervisor(options: {
  manager: WslWhaledConnectionManager
  bridgeActivity: WslWhaledBridgeActivity
  holder: WslDistroHolder
  hasUserVisibleWork: (distro: string) => boolean | Promise<boolean>
}): WslWhaledLivenessSupervisor {
  return new WslWhaledLivenessSupervisor({
    manager: options.manager,
    readRunning: readWslWhaledLivenessRunning,
    readIdentity: (distro, whaledPid) =>
      withStopFencedWslLivenessTransport(
        targetFor(distro),
        (transport) => readWslGuestIdentity(transport, whaledPid),
        () => null
      ),
    openWatch: (connection) =>
      probeThenWatchWslWhaledBridges(
        () =>
          withStopFencedWslLivenessTransport(
            targetFor(connection.distro, connection.environmentId),
            (transport) => openWslWhaledWatch(transport, connection.remotePort),
            unverifiableWslWhaledWatch
          ),
        options.bridgeActivity,
        connection.environmentId
      ),
    collectCensus: collectWslWhaledCensus,
    hasUserVisibleWork: options.hasUserVisibleWork,
    // Registered hosts use the default id; the idle-stop close lands before the exit's settle ends.
    wasIdleStopped: (distro) => isWslHostIdleStopped(defaultWslWhaledEnvironmentId(distro)),
    deferUntilRunning: deferUntilWslDistroRunning,
    requireRunning: async (distro) =>
      requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro),
    assertStillRunning: assertBackgroundStillRunning,
    // Liveness is background work: the holder may re-spawn only into a distro that runs (E9).
    ensureHolder: (distro) =>
      options.holder.ensureHeld(distro, {
        requireRunning: async () =>
          requireConfirmedRunning(await readSettledConfirmedRunningWslDistros(distro), distro)
      }),
    subscribePower: subscribeSystemPowerLifecycle
  })
}
