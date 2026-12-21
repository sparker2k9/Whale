import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  WhaleCloudSignInProgress,
  WhaleProfileAuthStatus,
  WhaleProfileListResult
} from '../../../shared/whale-profiles/whale-profiles'
import { getWhaleProfileListState } from '../../whale-profiles/profile-index-store'
import { isMultiProfileUiEnabled } from '../../whale-profiles/profile-ui-scope'
import type { WhaleAccountService } from '../../whale-profiles/whale-account-service'
import { onWhaleCloudSessionInvalidated } from '../../whale-profiles/cloud-session/profile-cloud-session-invalidation'
import {
  broadcastWhaleProfileAuthStatusChanged,
  broadcastWhaleProfileSignInProgressChanged,
  broadcastTeamPolicyChanges
} from './whale-profile-auth-status-broadcast'
import {
  getWhaleCloudSignInProgress,
  onWhaleCloudSignInProgressChanged
} from '../../whale-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'
import type { RegisterWhaleProfileHandlersOptions } from './whale-profile-action-handlers'

const WHALE_PROFILE_ACTION_IPC_CHANNELS = [
  'whaleProfiles:createLocal',
  'whaleProfiles:switch',
  'whaleProfiles:transferProject',
  'whaleProfiles:findProjectProfiles',
  'whaleProfiles:connectCurrent',
  'whaleProfiles:cancelSignIn',
  'whaleProfiles:createCloudLinked',
  'whaleProfiles:refreshAuth',
  'whaleProfiles:signOutCurrent',
  'whaleProfiles:selectOrg',
  'whaleProfiles:openCloudConsole'
] as const

const WHALE_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS = [
  'whaleProfiles:accountDeletionPreview',
  'whaleProfiles:accountDeletionStart'
] as const

export function registerWhaleProfileHandlers(
  store: Store,
  whaleAccount: WhaleAccountService,
  options: RegisterWhaleProfileHandlersOptions = {}
): void {
  ipcMain.handle('whaleProfiles:list', (): WhaleProfileListResult => ({
    ...getWhaleProfileListState(),
    multiProfileUi: isMultiProfileUiEnabled()
  }))

  ipcMain.handle('whaleProfiles:authStatus', (): WhaleProfileAuthStatus =>
    whaleAccount.getAuthStatus()
  )

  ipcMain.handle('whaleProfiles:signInProgress', (): WhaleCloudSignInProgress | null =>
    getWhaleCloudSignInProgress()
  )

  // Push background invalidation; re-entering onAuthMutation would loop into the relay coordinator that just failed.
  onWhaleCloudSessionInvalidated(broadcastWhaleProfileAuthStatusChanged)
  broadcastTeamPolicyChanges()
  onWhaleCloudSignInProgressChanged(broadcastWhaleProfileSignInProgressChanged)

  registerLazyIpcHandleGroup(WHALE_PROFILE_ACTION_IPC_CHANNELS, async (ipc) => {
    const { registerWhaleProfileActionHandlers } = await import('./whale-profile-action-handlers')
    registerWhaleProfileActionHandlers(store, whaleAccount, options, ipc)
  })

  registerLazyIpcHandleGroup(WHALE_PROFILE_ACCOUNT_DELETION_IPC_CHANNELS, async (ipc) => {
    const { registerWhaleProfileAccountDeletionHandlers } =
      await import('./whale-profile-account-deletion-handlers')
    registerWhaleProfileAccountDeletionHandlers(whaleAccount, ipc)
  })
}
