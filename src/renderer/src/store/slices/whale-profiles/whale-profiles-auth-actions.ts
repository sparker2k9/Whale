import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { hostCopyCodeText } from '@/lib/host-copy/host-copy-text'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import type {
  ConnectCurrentWhaleProfileResult,
  CreateCloudLinkedWhaleProfileResult,
  RefreshCurrentWhaleProfileAuthResult,
  SelectWhaleProfileOrgResult,
  SignOutCurrentWhaleProfileResult
} from '../../../../../shared/whale-profiles/whale-profiles'
import type { AppState } from '../../types'
import { SIGN_IN_FAILED_TOAST_ID } from './whale-sign-in-failed-toast-id'

function showSignInFailedToast(description: string): void {
  toast.error(
    translate('auto.store.slices.whale.profiles.33290e88ed', 'Failed to connect profile'),
    {
      id: SIGN_IN_FAILED_TOAST_ID,
      // Why: it lands while the person is still in the browser, so it waits for them.
      duration: Infinity,
      description
    }
  )
}

export type WhaleProfilesAuthActions = {
  createCloudLinkedWhaleProfile: (args: {
    orgId?: string
    name?: string
  }) => Promise<CreateCloudLinkedWhaleProfileResult | null>
  connectCurrentWhaleProfile: () => Promise<ConnectCurrentWhaleProfileResult | null>
  refreshCurrentWhaleProfileAuth: () => Promise<RefreshCurrentWhaleProfileAuthResult | null>
  signOutCurrentWhaleProfile: (options?: {
    suppressSuccessToast?: boolean
  }) => Promise<SignOutCurrentWhaleProfileResult | null>
  selectWhaleProfileOrg: (orgId: string) => Promise<SelectWhaleProfileOrgResult | null>
}

export const createWhaleProfilesAuthActions: StateCreator<
  AppState,
  [],
  [],
  WhaleProfilesAuthActions
> = (set, get) => {
  let nextConnectAttempt = 0
  let appliedConnectAttempt = 0

  return {
    createCloudLinkedWhaleProfile: async (args) => {
      try {
        const result = await window.api.whaleProfiles.createCloudLinked(args)
        set({
          whaleProfileAuthStatus: result.auth,
          ...(result.status === 'created'
            ? {
                activeWhaleProfileId: result.activeProfileId,
                whaleProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'created') {
          toast.success(
            translate('auto.store.slices.whale.profiles.319d7cf39b', 'Cloud profile created')
          )
        } else if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.whale.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.whale.profiles.f0c9e11a6d',
              'Failed to create cloud profile'
            ),
            { description: result.error }
          )
          // A profile whose local setup failed is still saved, so list it.
          void get().fetchWhaleProfiles()
        }
        return result
      } catch (err) {
        console.error('Failed to create Whale cloud profile:', err)
        toast.error(
          translate(
            'auto.store.slices.whale.profiles.f0c9e11a6d',
            'Failed to create cloud profile'
          ),
          {
            description: readIpcErrorDetail(err) ?? String(err)
          }
        )
        return null
      }
    },

    connectCurrentWhaleProfile: async () => {
      const attempt = ++nextConnectAttempt
      try {
        // Pending PKCE must not block retry; newer linked waits supersede older callbacks.
        const result = await window.api.whaleProfiles.connectCurrent()
        if (attempt < appliedConnectAttempt) {
          return result
        }
        // Why: a new failure updates the toast in place; dismissing first can swallow it mid-exit.
        // A superseded attempt's late result must not clear a newer attempt's failure.
        if (attempt === nextConnectAttempt && result.status !== 'failed') {
          toast.dismiss(SIGN_IN_FAILED_TOAST_ID)
        }
        const alreadyConnected = get().whaleProfileAuthStatus?.state === 'connected'
        set({
          whaleProfileAuthStatus: result.auth,
          ...(result.status === 'connected'
            ? {
                activeWhaleProfileId: result.activeProfileId,
                whaleProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'connected') {
          appliedConnectAttempt = attempt
          if (!alreadyConnected) {
            toast.success(
              translate('auto.store.slices.whale.profiles.9fcb07a796', 'Profile connected')
            )
          }
        } else if (result.status === 'unconfigured') {
          toast.error(
            translate(
              'auto.store.slices.whale.profiles.8b8fa73174',
              'Whale Cloud sign-in is not configured'
            ),
            {
              description: result.auth.setupMessage
            }
          )
        } else if (result.status === 'timed-out' && !alreadyConnected) {
          toast.error(
            translate('auto.store.slices.whale.profiles.signInTimedOut', 'Sign-in timed out')
          )
        } else if (
          result.status === 'failed' &&
          !alreadyConnected &&
          result.auth.state !== 'connected'
        ) {
          showSignInFailedToast(
            hostCopyCodeText(result.errorCode, translate, result.errorParams) ?? result.error
          )
        }
        return result
      } catch (err) {
        console.error('Failed to connect Whale profile:', err)
        if (
          attempt >= appliedConnectAttempt &&
          get().whaleProfileAuthStatus?.state !== 'connected'
        ) {
          showSignInFailedToast(readIpcErrorDetail(err) ?? String(err))
        }
        return null
      }
    },

    refreshCurrentWhaleProfileAuth: async () => {
      try {
        const result = await window.api.whaleProfiles.refreshAuth()
        set({
          whaleProfileAuthStatus: result.auth,
          ...(result.status === 'refreshed'
            ? {
                activeWhaleProfileId: result.activeProfileId,
                whaleProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.whale.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.whale.profiles.2f6c78a039',
              'Failed to refresh profile auth'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to refresh Whale profile auth:', err)
        toast.error(
          translate(
            'auto.store.slices.whale.profiles.2f6c78a039',
            'Failed to refresh profile auth'
          ),
          {
            description: readIpcErrorDetail(err) ?? String(err)
          }
        )
        return null
      }
    },

    signOutCurrentWhaleProfile: async (options) => {
      nextConnectAttempt += 1
      appliedConnectAttempt = nextConnectAttempt
      toast.dismiss(SIGN_IN_FAILED_TOAST_ID)
      try {
        const result = await window.api.whaleProfiles.signOutCurrent()
        set({
          activeWhaleProfileId: result.activeProfileId,
          whaleProfiles: result.profiles,
          whaleProfileAuthStatus: result.auth
        })
        if (!options?.suppressSuccessToast && result.auth.state !== 'connected') {
          toast.success(
            translate('auto.store.slices.whale.profiles.a37b5e6d37', 'Signed out of Whale')
          )
        }
        return result
      } catch (err) {
        console.error('Failed to sign out of Whale profile:', err)
        toast.error(
          translate('auto.store.slices.whale.profiles.83600521e7', 'Failed to sign out'),
          {
            description: readIpcErrorDetail(err) ?? String(err)
          }
        )
        return null
      }
    },

    selectWhaleProfileOrg: async (orgId) => {
      try {
        const result = await window.api.whaleProfiles.selectOrg({ orgId })
        set({
          whaleProfileAuthStatus: result.auth,
          ...(result.status === 'selected'
            ? {
                activeWhaleProfileId: result.activeProfileId,
                whaleProfiles: result.profiles
              }
            : {})
        })
        if (result.status === 'reconnect-required') {
          toast.error(
            translate('auto.store.slices.whale.profiles.d6e764e7db', 'Reconnect this profile')
          )
        } else if (result.status === 'failed') {
          toast.error(
            translate(
              'auto.store.slices.whale.profiles.76deec8f58',
              'Failed to switch organization'
            ),
            { description: result.error }
          )
        }
        return result
      } catch (err) {
        console.error('Failed to switch Whale profile org:', err)
        toast.error(
          translate('auto.store.slices.whale.profiles.76deec8f58', 'Failed to switch organization'),
          {
            description: readIpcErrorDetail(err) ?? String(err)
          }
        )
        return null
      }
    }
  }
}
