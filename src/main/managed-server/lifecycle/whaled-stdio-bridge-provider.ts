// Lost channels drop their sockets but keep the listener; tunnel reconnect logic owns recovery.
import { WhaledStdioBridgeUnavailableError } from '../../whaled/diagnostics/whaled-host-unavailable'
import type { WhaledHostTransport } from '../install/whaled-host-transport'
import {
  checkWhaledStdioBridge,
  openWhaledStdioBridgeChannel,
  resolveWhaledStdioBridge,
  type WhaledStdioBridge
} from './whaled-stdio-bridge'
import { listenWhaledStdioBridge } from './whaled-stdio-bridge-listener'

import type { RemoteCommandChannel } from '../install/remote-install-transport'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import type {
  PortForwardStartOptions,
  SshPortForwardProvider,
  StartedPortForward
} from '../../ssh/port-forwarding/ssh-port-forward-provider'

export type WhaledStdioBridgeDependencies = {
  resolveBridge: (conn: WhaledHostTransport, port: number) => Promise<WhaledStdioBridge>
  checkBridge: (conn: WhaledHostTransport, bridge: WhaledStdioBridge) => Promise<unknown>
  openChannel: (
    conn: WhaledHostTransport,
    bridge: WhaledStdioBridge
  ) => Promise<RemoteCommandChannel>
}

export const WHALED_STDIO_BRIDGE_DEPENDENCIES: WhaledStdioBridgeDependencies = {
  resolveBridge: resolveWhaledStdioBridge,
  checkBridge: checkWhaledStdioBridge,
  openChannel: openWhaledStdioBridgeChannel
}

export class WhaledStdioBridgePortForwardProvider implements SshPortForwardProvider {
  constructor(
    private readonly dependencies: WhaledStdioBridgeDependencies = WHALED_STDIO_BRIDGE_DEPENDENCIES
  ) {}

  canHandle(conn: SshConnection): boolean {
    return conn.getClient() !== null || conn.usesSystemSshTransport()
  }

  start(conn: SshConnection, options: PortForwardStartOptions): Promise<StartedPortForward> {
    return startWhaledStdioBridge(conn, options, this.dependencies)
  }
}

export async function startWhaledStdioBridge(
  host: WhaledHostTransport,
  options: PortForwardStartOptions,
  deps: WhaledStdioBridgeDependencies,
  maxChannels?: number
): Promise<StartedPortForward> {
  let bridge: Promise<WhaledStdioBridge> | null = null
  // Retry failed bridge resolution on the next socket.
  const resolveBridge = (): Promise<WhaledStdioBridge> => {
    bridge ??= deps.resolveBridge(host, options.remotePort).catch((error: unknown) => {
      bridge = null
      throw error
    })
    return bridge
  }
  try {
    await deps.checkBridge(host, await resolveBridge())
  } catch (error) {
    if (error instanceof WhaledStdioBridgeUnavailableError) {
      throw error
    }
    // Lost contact does not prove bridge absence; let new sockets resolve it again.
    console.warn('[ssh] Whale stdio bridge check was unverifiable:', error)
  }
  return listenWhaledStdioBridge(
    options,
    async () => {
      const resolved = await resolveBridge()
      return { channel: await deps.openChannel(host, resolved), mode: resolved.mode }
    },
    maxChannels
  )
}
