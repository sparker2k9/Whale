import { ipcRenderer } from 'electron'
import { subscribeToIpc } from '../subscribe-to-ipc'
import type { PreloadApi } from '../../api-types'
import {
  WHALE_PROFILE_AUTH_STATUS_CHANGED_CHANNEL,
  WHALE_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL
} from '../../../shared/whale-profiles/whale-profile-channels'
import type {
  WhaleCloudSignInProgress,
  WhaleProfileListResult,
  SwitchWhaleProfileResult,
  TransferWhaleProfileProjectResult
} from '../../../shared/whale-profiles/whale-profiles'
import { prepareAndInvokeAppRestart } from '../../renderer/restart/renderer-restart-wiring'
import { awaitBeforeUnloadCheckpoint } from '../../renderer/renderer-runtime'

export const whaleProfilesApi = {
  initialManagedDevice: process.argv.includes('--whale-managed-device'),
  list: () => ipcRenderer.invoke('whaleProfiles:list'),
  authStatus: () => ipcRenderer.invoke('whaleProfiles:authStatus'),
  onAuthStatusChanged: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    return subscribeToIpc(WHALE_PROFILE_AUTH_STATUS_CHANGED_CHANNEL, listener)
  },
  onSignInProgressChanged: (
    callback: (progress: WhaleCloudSignInProgress | null) => void
  ): (() => void) => {
    const listener = (_event: unknown, progress: WhaleCloudSignInProgress | null): void =>
      callback(progress)
    return subscribeToIpc(WHALE_PROFILE_SIGN_IN_PROGRESS_CHANGED_CHANNEL, listener)
  },
  createLocal: (args) => ipcRenderer.invoke('whaleProfiles:createLocal', args),
  createCloudLinked: (args) => ipcRenderer.invoke('whaleProfiles:createCloudLinked', args),
  switchProfile: (args) =>
    prepareAndInvokeAppRestart(
      window,
      (): Promise<SwitchWhaleProfileResult> => ipcRenderer.invoke('whaleProfiles:switch', args),
      awaitBeforeUnloadCheckpoint,
      (result) => result.status !== 'already-active'
    ),
  transferProject: async (args) => {
    const invoke = (): Promise<TransferWhaleProfileProjectResult> =>
      ipcRenderer.invoke('whaleProfiles:transferProject', args)
    if (args.mode !== 'move') {
      return invoke()
    }
    const current: WhaleProfileListResult = await ipcRenderer.invoke('whaleProfiles:list')
    if (args.sourceProfileId !== current.activeProfileId) {
      return invoke()
    }
    return prepareAndInvokeAppRestart(
      window,
      invoke,
      awaitBeforeUnloadCheckpoint,
      (result) => result.status === 'transferred' && result.appExit !== undefined
    )
  },
  findProjectProfiles: (args) => ipcRenderer.invoke('whaleProfiles:findProjectProfiles', args),
  connectCurrent: () => ipcRenderer.invoke('whaleProfiles:connectCurrent'),
  signInProgress: () => ipcRenderer.invoke('whaleProfiles:signInProgress'),
  cancelSignIn: () => ipcRenderer.invoke('whaleProfiles:cancelSignIn'),
  refreshAuth: () => ipcRenderer.invoke('whaleProfiles:refreshAuth'),
  signOutCurrent: () => ipcRenderer.invoke('whaleProfiles:signOutCurrent'),
  selectOrg: (args) => ipcRenderer.invoke('whaleProfiles:selectOrg', args),
  openCloudConsole: (args) => ipcRenderer.invoke('whaleProfiles:openCloudConsole', args),
  accountDeletionPreview: () => ipcRenderer.invoke('whaleProfiles:accountDeletionPreview'),
  accountDeletionStart: (args) => ipcRenderer.invoke('whaleProfiles:accountDeletionStart', args)
} satisfies PreloadApi['whaleProfiles']
