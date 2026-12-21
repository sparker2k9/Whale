// Whether a bot's Whale Cloud features wait on this window's Whale sign-in.
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useBotHostConnectorStatus } from '@/lib/bot-catalog'
import { whaleCloudNeedsSignIn } from '../../../../shared/bots/host-whale-sign-in'
import type { WhaleProfileAuthStatus } from '../../../../shared/whale-profiles/whale-profiles'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

function signedOut(status: WhaleProfileAuthStatus | null): boolean {
  return status?.state === 'local' || status?.state === 'reconnect-required'
}

/** `useWhaleCloudSignedOut` for code outside React. */
export function readWhaleCloudSignedOut(
  hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
): boolean {
  return (
    hostId === LOCAL_EXECUTION_HOST_ID && signedOut(useAppStore.getState().whaleProfileAuthStatus)
  )
}

/**
 * Whether Whale Cloud features of `hostId`'s bots wait on this window's sign-in. Only this computer's:
 * Sign in here signs in this desktop, never a paired server.
 */
export function useWhaleCloudSignedOut(hostId: ExecutionHostId = LOCAL_EXECUTION_HOST_ID): boolean {
  return useAppStoreKey(
    'whaleProfileAuthStatus',
    (whaleProfileAuthStatus) =>
      hostId === LOCAL_EXECUTION_HOST_ID && signedOut(whaleProfileAuthStatus)
  )
}

/**
 * Whether this computer's bots wait on its Whale sign-in: signed out, or signed in with a sign-in Whale
 * Cloud refuses (its bots.list connector status), which only signing in again fixes.
 */
export function useWhaleCloudNeedsSignIn(): boolean {
  const signedOut = useWhaleCloudSignedOut(LOCAL_EXECUTION_HOST_ID)
  const connector = useBotHostConnectorStatus(LOCAL_EXECUTION_HOST_ID)
  return signedOut || whaleCloudNeedsSignIn(connector)
}
