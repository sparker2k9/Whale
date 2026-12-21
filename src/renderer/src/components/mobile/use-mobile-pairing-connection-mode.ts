import { useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useWhaleTeamFeatureBlocked } from '@/lib/whale-team-policy'
import { WHALE_CLOUD_TEAM_POLICY_FLAGS } from '../../../../shared/whale-profiles/whale-cloud-team-policy'
import {
  nextMobilePairingConnectionMode,
  resolveMobilePairingConnectionMode,
  type MobilePairingConnectionMode
} from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'

/** Resolve persisted mode and sign-in consistently across MobilePage and MobilePane. */
export function useMobilePairingConnectionMode(): [
  MobilePairingConnectionMode,
  React.Dispatch<React.SetStateAction<MobilePairingConnectionMode>>
] {
  const savedConnectionMode = useAppStoreKey(
    'settings',
    (settings) => settings?.mobilePairingConnectionMode
  )
  const signedIn = useAppStoreKey(
    'whaleProfileAuthStatus',
    (whaleProfileAuthStatus) => whaleProfileAuthStatus?.state === 'connected'
  )
  const relayBlocked = useWhaleTeamFeatureBlocked(WHALE_CLOUD_TEAM_POLICY_FLAGS.mobileRelay)
  const [connectionMode, setConnectionMode] = useState<MobilePairingConnectionMode>(() =>
    resolveMobilePairingConnectionMode(savedConnectionMode, { signedIn })
  )
  const [resolvedFrom, setResolvedFrom] = useState({ savedConnectionMode, signedIn })
  if (
    resolvedFrom.savedConnectionMode !== savedConnectionMode ||
    resolvedFrom.signedIn !== signedIn
  ) {
    const previousSaved = resolvedFrom.savedConnectionMode
    setResolvedFrom({ savedConnectionMode, signedIn })
    setConnectionMode((current) =>
      nextMobilePairingConnectionMode({
        current,
        previousSaved,
        saved: savedConnectionMode,
        signedIn
      })
    )
  }
  return [relayBlocked ? 'local-only' : connectionMode, setConnectionMode]
}
