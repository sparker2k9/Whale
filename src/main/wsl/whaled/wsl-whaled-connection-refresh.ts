/** A reconnect that found the same whaled on the same port keeps its bridge; only its facts change. */
import type { WslWhaledConnection } from './wsl-whaled-connection-types'
import type { WslWhaledLaunch } from './wsl-whaled-launch-contract'

/** The connection with the launch's facts and offer, or null when none of them changed. */
export function refreshedWslWhaledConnection(
  connection: WslWhaledConnection,
  launch: Extract<WslWhaledLaunch, { outcome: 'ready' }>,
  pairingOffer: string
): WslWhaledConnection | null {
  const deferredUpdate = launch.deferredUpdate ?? null
  const changed =
    pairingOffer !== connection.pairingOffer ||
    launch.fullVersion !== connection.fullVersion ||
    launch.pid !== connection.pid ||
    JSON.stringify(deferredUpdate) !== JSON.stringify(connection.deferredUpdate)
  if (!changed) {
    return null
  }
  const { fullVersion, pid } = launch
  return { ...connection, pairingOffer, fullVersion, pid, deferredUpdate }
}
