import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import type {
  WhaleCloudSignInProgress,
  WhaleProfileAuthStatus,
  WhaleProfileSummary,
  SwitchWhaleProfileResult,
  TransferWhaleProfileProjectArgs,
  TransferWhaleProfileProjectResult
} from '../../../../../shared/whale-profiles/whale-profiles'
import type { AppState } from '../../types'
import { deferAsyncActions } from '../../lazy-async-slice-actions'
import type { WhaleProfilesAuthActions } from './whale-profiles-auth-actions'

export type WhaleProfilesSlice = WhaleProfilesAuthActions & {
  whaleProfiles: WhaleProfileSummary[]
  activeWhaleProfileId: string | null
  whaleProfileAuthStatus: WhaleProfileAuthStatus | null
  whaleProfileAuthStatusError: string | null
  whaleProfileAuthStatusLoading: boolean
  whaleProfileSignInProgress: WhaleCloudSignInProgress | null
  whaleProfilesMultiProfileUi: boolean
  whaleProfilesLoading: boolean
  whaleProfileSwitching: boolean
  fetchWhaleProfiles: () => Promise<void>
  fetchWhaleProfileAuthStatus: (
    reason?: 'initial' | 'retry' | 'refresh' | 'mount'
  ) => Promise<WhaleProfileAuthStatus | null>
  createLocalWhaleProfile: (name?: string) => Promise<WhaleProfileSummary | null>
  switchWhaleProfile: (profileId: string) => Promise<SwitchWhaleProfileResult | null>
  transferWhaleProfileProject: (
    args: TransferWhaleProfileProjectArgs
  ) => Promise<TransferWhaleProfileProjectResult | null>
}

function formatAuthStatusError(err: unknown): string {
  return (
    readIpcErrorDetail(err) ??
    translate(
      'auto.store.slices.whale.profiles.authStatusFailed',
      'Could not verify your organization sign-in status.'
    )
  )
}

// Auth actions never reject; a chunk that fails to load settles to their failure result with feedback.
function authActionLoadFailure(error: unknown): null {
  console.error('Failed to load Whale profile auth actions:', error)
  toast.error(
    translate('auto.store.slices.whale.profiles.33290e88ed', 'Failed to connect profile'),
    {
      description: readIpcErrorDetail(error) ?? String(error)
    }
  )
  return null
}

// Main pushes session and team-policy changes as forced reads, so a surface mount just after a good read reuses it.
const MOUNT_READ_FRESH_MS = 60_000

const createAuthStatusReader: StateCreator<
  AppState,
  [],
  [],
  WhaleProfilesSlice['fetchWhaleProfileAuthStatus']
> = (set, get) => {
  let pending: Promise<WhaleProfileAuthStatus | null> | null = null
  let readAt = Number.NEGATIVE_INFINITY

  return (reason = 'refresh') => {
    const { whaleProfileAuthStatus, whaleProfileAuthStatusError } = get()
    if (reason === 'initial' && (whaleProfileAuthStatus || whaleProfileAuthStatusError)) {
      return Promise.resolve(whaleProfileAuthStatus)
    }
    if (
      reason === 'mount' &&
      whaleProfileAuthStatus &&
      !whaleProfileAuthStatusError &&
      Date.now() - readAt < MOUNT_READ_FRESH_MS
    ) {
      return Promise.resolve(whaleProfileAuthStatus)
    }
    // Gate mounts and retries share a read. An auth-change notification needs a fresh snapshot.
    if (pending && reason !== 'refresh') {
      return pending
    }
    const request = Promise.resolve()
      .then(() => window.api.whaleProfiles.authStatus())
      .then((status) => {
        if (pending === request) {
          readAt = Date.now()
          set({ whaleProfileAuthStatus: status, whaleProfileAuthStatusError: null })
        }
        return status
      })
      .catch((err: unknown) => {
        if (pending === request) {
          console.error('Failed to fetch Whale profile auth status:', err)
          set({ whaleProfileAuthStatusError: formatAuthStatusError(err) })
        }
        return null
      })
      .finally(() => {
        if (pending === request) {
          pending = null
          set({ whaleProfileAuthStatusLoading: false })
        }
      })
    pending = request
    set({ whaleProfileAuthStatusLoading: true })
    return request
  }
}

export const createWhaleProfilesSlice: StateCreator<AppState, [], [], WhaleProfilesSlice> = (
  set,
  get,
  api
) => ({
  whaleProfiles: [],
  activeWhaleProfileId: null,
  whaleProfileAuthStatus: null,
  whaleProfileAuthStatusError: null,
  whaleProfileAuthStatusLoading: false,
  whaleProfileSignInProgress: null,
  whaleProfilesMultiProfileUi: false,
  whaleProfilesLoading: false,
  whaleProfileSwitching: false,

  fetchWhaleProfiles: async () => {
    set({ whaleProfilesLoading: true })
    try {
      const [state] = await Promise.all([
        window.api.whaleProfiles.list(),
        get().fetchWhaleProfileAuthStatus('initial')
      ])
      set({
        activeWhaleProfileId: state.activeProfileId,
        whaleProfiles: state.profiles,
        whaleProfilesMultiProfileUi: state.multiProfileUi
      })
    } catch (err) {
      console.error('Failed to fetch Whale profiles:', err)
    } finally {
      set({ whaleProfilesLoading: false })
    }
  },

  fetchWhaleProfileAuthStatus: createAuthStatusReader(set, get, api),

  createLocalWhaleProfile: async (name) => {
    try {
      const state = await window.api.whaleProfiles.createLocal({ name })
      set({
        activeWhaleProfileId: state.activeProfileId,
        whaleProfiles: state.profiles
      })
      void get().fetchWhaleProfileAuthStatus()
      return state.profile
    } catch (err) {
      console.error('Failed to create Whale profile:', err)
      toast.error(
        translate('auto.store.slices.whale.profiles.612f7f6861', 'Failed to create profile'),
        {
          description: readIpcErrorDetail(err) ?? String(err)
        }
      )
      return null
    }
  },

  // Sign-in, sign-out and org actions run on user request, so their code loads on first call.
  ...deferAsyncActions(
    () =>
      import('./whale-profiles-auth-actions').then((m) =>
        m.createWhaleProfilesAuthActions(set, get, api)
      ),
    [
      'createCloudLinkedWhaleProfile',
      'connectCurrentWhaleProfile',
      'refreshCurrentWhaleProfileAuth',
      'signOutCurrentWhaleProfile',
      'selectWhaleProfileOrg'
    ],
    {
      createCloudLinkedWhaleProfile: authActionLoadFailure,
      connectCurrentWhaleProfile: authActionLoadFailure,
      refreshCurrentWhaleProfileAuth: authActionLoadFailure,
      signOutCurrentWhaleProfile: authActionLoadFailure,
      selectWhaleProfileOrg: authActionLoadFailure
    }
  ),

  switchWhaleProfile: async (profileId) => {
    if (!profileId || profileId === get().activeWhaleProfileId) {
      return { status: 'already-active' }
    }
    set({ whaleProfileSwitching: true })
    try {
      const result = await window.api.whaleProfiles.switchProfile({ profileId })
      if (result?.status !== 'relaunching' && result?.status !== 'relaunch-failed') {
        // Only a committed switch locks the switcher; stale already-active answers must unlock it.
        set({ whaleProfileSwitching: false })
      }
      return result
    } catch (err) {
      console.error('Failed to switch Whale profile:', err)
      set({ whaleProfileSwitching: false })
      toast.error(
        translate('auto.store.slices.whale.profiles.7d4bc516ee', 'Failed to switch profile'),
        {
          description: readIpcErrorDetail(err) ?? String(err)
        }
      )
      return null
    }
  },

  transferWhaleProfileProject: async (args) => {
    try {
      const result = await window.api.whaleProfiles.transferProject(args)
      if (result.status === 'duplicate-target') {
        toast.error(
          translate(
            'auto.store.slices.whale.profiles.f518e89aa5',
            'Project already exists in that profile'
          )
        )
      }
      if (result.status === 'transferred' && result.appExit) {
        set({ whaleProfileSwitching: true })
      }
      return result
    } catch (err) {
      console.error('Failed to transfer Whale profile project:', err)
      toast.error(
        translate('auto.store.slices.whale.profiles.f03ae7f27b', 'Failed to transfer project'),
        {
          description: readIpcErrorDetail(err) ?? String(err)
        }
      )
      return null
    }
  }
})
