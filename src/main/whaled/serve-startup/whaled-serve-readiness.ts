import type { ServeReadiness } from '../../server/serve-readiness'
import type { WhaleRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { buildServePairingReadiness } from '../../server/serve-pairing-readiness'
import type { WhaledHealth } from '../diagnostics/whaled-health'
import type { WhaledOptions } from './whaled-start-contract'

export async function buildWhaledServeReadiness(input: {
  options: WhaledOptions
  runtimeId: string
  rpc: Pick<WhaleRuntimeRpcServer, 'getWebSocketEndpoint' | 'createPairingOffer'>
  collectHealth: () => Promise<WhaledHealth>
}): Promise<ServeReadiness> {
  return {
    runtimeId: input.runtimeId,
    ...(await buildServePairingReadiness(input.options, input.rpc)),
    // WSL CLI reconciliation runs only in desktop launch, so no repair is pending here.
    managedWslCliReconciliation: 'settled',
    // Deployers inspect readiness health to reject hosts whose terminal daemon is unavailable.
    health: await input.collectHealth()
  }
}
