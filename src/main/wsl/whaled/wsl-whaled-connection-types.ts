import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { WhaledTunnelIdentity } from '../../managed-server/lifecycle/whaled-managed-tunnel-identity'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { WslDistroHolder } from '../discovery/wsl-distro-holder-types'
import type { WslWhaledConnectionStatus } from './wsl-whaled-connection-status'
import type { WslWhaledDeployOptions, WslWhaledLaunch } from './wsl-whaled-launch-contract'
import type { WslWhaledHostTarget } from './wsl-whaled-host-target'
import type { WslWhaledPairingRecovery } from './wsl-whaled-pairing-identity'
import type { WslWhaledStdioBridgeOptions } from './wsl-whaled-stdio-bridge'

/** One open bridge to a distro's whaled, as the connection manager publishes it. */
export type WslWhaledConnection = {
  distro: string
  environmentId: string
  /** The loopback port on this machine the pairing offer points at. */
  localPort: number
  /** whaled's port inside the distro. */
  remotePort: number
  fullVersion: string
  /** whaled's pid inside the distro, from its pid file; null when unreadable. */
  pid: number | null
  /** The Linux account whaled runs as; null when the launch couldn't read it. */
  linuxUser: string | null
  /** The distro's default account when it differs from `linuxUser`. */
  defaultLinuxUser: string | null
  /** whaled's pairing code, with its endpoint rewritten to `ws://127.0.0.1:<localPort>`. */
  pairingOffer: string
  /** An app update the incumbent `fullVersion` is waiting to take (live terminals). */
  deferredUpdate: WslHostDeferredUpdate | null
  close(): Promise<void>
}

export type WslWhaledConnectionDependencies = {
  holder?: WslDistroHolder
  getPairingOffer?: (environmentId: string) => PairingOffer | null | Promise<PairingOffer | null>
  /** The bridge port the host's record saved: rebinding it keeps the pairing across app restarts. */
  recordedLocalPort?: (environmentId: string) => number | null | Promise<number | null>
  deployAndLaunch?: (distro: string, options: WslWhaledDeployOptions) => Promise<WslWhaledLaunch>
  createTransport?: (target: WslWhaledHostTarget) => WhaledHostTransport
  listen?: (
    transport: WhaledHostTransport,
    options: WslWhaledStdioBridgeOptions
  ) => Promise<StartedPortForward>
  verifyIdentity?: (
    pairingOffer: string,
    readiness: ServeReadiness
  ) => Promise<WhaledTunnelIdentity>
  /** Re-pairs a refused enrolled token; without it a refusal fails the connect. */
  pairingRecovery?: Omit<WslWhaledPairingRecovery, 'environmentId'>
  /** A connection (re)opened, its offer changed, or its status moved; null once it closed. */
  onChange?: (
    distro: string,
    connection: WslWhaledConnection | null,
    status: WslWhaledConnectionStatus
  ) => void
}
