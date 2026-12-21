import { hostMallocTunablesLaunchEnv } from '../../memory/host-malloc-tunables'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'

/** An older slot would leak GLIBC_TUNABLES to user shells, so only this build's own slot gets it. */
export function withOwnBuildLaunchEnv<T extends WhaledHostTransport>(
  conn: T,
  ownBuildVersion: () => string | null
): T {
  const whaledLaunchEnv: WhaledHostTransport['whaledLaunchEnv'] = async (launch) => [
    ...((await conn.whaledLaunchEnv?.(launch)) ?? []),
    ...(launch.fullVersion === ownBuildVersion() ? hostMallocTunablesLaunchEnv() : [])
  ]
  // Delegate rather than spread so prototype methods survive; #private fields would still need explicit forwarding.
  return Object.create(conn, { whaledLaunchEnv: { value: whaledLaunchEnv } })
}
