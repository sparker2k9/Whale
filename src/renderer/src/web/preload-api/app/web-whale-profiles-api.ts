import type { PreloadApi } from '../../../../../preload/api-types'
import {
  DEFAULT_LOCAL_WHALE_PROFILE_ID,
  createDefaultLocalWhaleProfile
} from '../../../../../shared/whale-profiles/whale-profiles'
import { noopUnsubscribe } from '../web-storage'

export function createWebWhaleProfilesApi(): Partial<PreloadApi> {
  const webWhaleProfileAuthStatus = () =>
    Promise.resolve({
      activeProfileId: DEFAULT_LOCAL_WHALE_PROFILE_ID,
      configured: false,
      state: 'unconfigured' as const,
      persistence: 'none' as const,
      setupMessage: 'Whale Cloud sign-in is not available in the browser fallback.'
    })
  return {
    whaleProfiles: {
      list: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_WHALE_PROFILE_ID,
          profiles: [createDefaultLocalWhaleProfile(0)],
          multiProfileUi: false
        }),
      authStatus: webWhaleProfileAuthStatus,
      onAuthStatusChanged: () => noopUnsubscribe,
      onSignInProgressChanged: () => noopUnsubscribe,
      createLocal: () =>
        Promise.resolve({
          activeProfileId: DEFAULT_LOCAL_WHALE_PROFILE_ID,
          profiles: [createDefaultLocalWhaleProfile(0)],
          profile: createDefaultLocalWhaleProfile(0)
        }),
      createCloudLinked: async () => ({
        status: 'unconfigured',
        auth: await webWhaleProfileAuthStatus()
      }),
      switchProfile: () => Promise.resolve({ status: 'already-active' }),
      transferProject: (args) =>
        Promise.resolve({
          status: 'duplicate-target',
          sourceProfileId: args.sourceProfileId,
          targetProfileId: args.targetProfileId,
          sourceRepoId: args.repoId,
          duplicateRepoId: args.repoId
        }),
      findProjectProfiles: async () => ({ projects: [] }),
      connectCurrent: async () => ({
        status: 'unconfigured',
        auth: await webWhaleProfileAuthStatus()
      }),
      signInProgress: async () => null,
      cancelSignIn: async () => {},
      refreshAuth: async () => ({
        status: 'unconfigured',
        auth: await webWhaleProfileAuthStatus()
      }),
      signOutCurrent: async () => ({
        status: 'signed-out',
        auth: await webWhaleProfileAuthStatus(),
        activeProfileId: DEFAULT_LOCAL_WHALE_PROFILE_ID,
        profiles: [createDefaultLocalWhaleProfile(0)]
      }),
      selectOrg: async () => ({
        status: 'unconfigured',
        auth: await webWhaleProfileAuthStatus()
      }),
      openCloudConsole: async () => ({ status: 'unconfigured' }),
      accountDeletionPreview: async () => ({ status: 'unconfigured' }),
      accountDeletionStart: async () => ({
        status: 'failed',
        error: '',
        errorCode: 'unconfigured'
      })
    }
  }
}
