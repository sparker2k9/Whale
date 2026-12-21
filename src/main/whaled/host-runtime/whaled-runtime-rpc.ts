import { WhaleRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { WhaleRuntimeService } from '../../runtime/whale-runtime'
import type { WhaledOptions } from '../serve-startup/whaled-start-contract'
import { whaledCandidateUncommitted } from '../host-lifecycle/whaled-supervisor-channel'
import { resolveWhaledWebClientRoot } from '../serve-startup/whaled-command-arguments'
import {
  clearDesktopRuntimeFallbackPort,
  whaledWsPortOptions
} from '../serve-startup/whaled-ws-port-policy'

export function createWhaledRuntimeRpcServer(
  runtime: WhaleRuntimeService,
  userDataPath: string,
  options: WhaledOptions,
  bindHost: string,
  onRemoteRuntimeClientReady?: () => void
): WhaleRuntimeRpcServer {
  clearDesktopRuntimeFallbackPort(userDataPath)
  return new WhaleRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    fenceUntilCommitted: whaledCandidateUncommitted(),
    // Pin operator exposure across restarts; pairing must not silently widen a loopback bind.
    pinnedBindHost: bindHost,
    onRemoteRuntimeClientReady: onRemoteRuntimeClientReady && {
      notify: onRemoteRuntimeClientReady,
      includeForwardedPairings: Boolean(options.pairingAddress)
    },
    serveNetworkSources: {
      allowPublic: options.allowPublic === true,
      refusePublic: options.refusePublic === true,
      pairingAddress: options.pairingAddress ?? null
    },
    webClientRoot: resolveWhaledWebClientRoot(options.webClientRoot),
    ...whaledWsPortOptions(options.port)
  })
}
