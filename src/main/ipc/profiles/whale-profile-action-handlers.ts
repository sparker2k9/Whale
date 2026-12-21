import { ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type {
  CreateLocalWhaleProfileArgs,
  CreateLocalWhaleProfileResult,
  CreateCloudLinkedWhaleProfileArgs,
  CreateCloudLinkedWhaleProfileResult,
  FindWhaleProfileProjectsByPathArgs,
  FindWhaleProfileProjectsByPathResult,
  WhaleProfileAppExit,
  RefreshCurrentWhaleProfileAuthResult,
  SwitchWhaleProfileArgs,
  SwitchWhaleProfileResult,
  TransferWhaleProfileProjectArgs,
  TransferWhaleProfileProjectResult,
  ConnectCurrentWhaleProfileResult,
  SelectWhaleProfileOrgArgs,
  SelectWhaleProfileOrgResult,
  SignOutCurrentWhaleProfileResult
} from '../../../shared/whale-profiles/whale-profiles'
import {
  createLocalWhaleProfile,
  getWhaleProfileListState,
  setActiveWhaleProfile
} from '../../whale-profiles/profile-index-store'
import { initializeNewWhaleProfileState } from '../../whale-profiles/storage/new-profile-state'
import { getProfileUserDataPath } from '../../whale-profiles/profile-storage-paths'
import { transferWhaleProfileProject } from '../../whale-profiles/project-transfer/profile-project-transfer'
import { transferActiveProfileProject } from '../../whale-profiles/project-transfer/profile-active-transfer'
import { findWhaleProfileProjectsByPath } from '../../whale-profiles/catalog/profile-project-presence'
import {
  flushActiveProfileBeforeFileMutation,
  flushActiveProfileBeforeRelaunch
} from '../../whale-profiles/storage/profile-persistence-deadline'
import { normalizeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { WhaleAccountService } from '../../whale-profiles/whale-account-service'
import {
  isWhaleCloudConsoleSection,
  type WhaleCloudConsoleOpenResult
} from '../../../shared/whale-cloud-console'
import { cancelWhaleCloudSignIn } from '../../whale-profiles/cloud-auth/profile-cloud-sign-in-progress'
import { isSignInRequiredByManagedPolicy } from '../../whale-profiles/managed-policy/managed-policy-state'
import { profileIdFromArgs } from './whale-profile-id-arg'
import { scheduleProfileRelaunch } from './whale-profile-relaunch'
import { transferProjectArgsFromUnknown } from './whale-profile-project-transfer-args'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

export type RegisterWhaleProfileHandlersOptions = {
  onBeforeRelaunch?: () => void | Promise<void>
  onRelaunchCommitted?: () => void
}

function findProjectsByPathArgsFromUnknown(args: unknown): FindWhaleProfileProjectsByPathArgs {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_whale_profile_project_path')
  }
  const candidate = args as FindWhaleProfileProjectsByPathArgs
  const path = typeof candidate.path === 'string' ? candidate.path.trim() : ''
  if (!path) {
    throw new Error('invalid_whale_profile_project_path')
  }
  let executionHostId: FindWhaleProfileProjectsByPathArgs['executionHostId'] = null
  if (candidate.executionHostId !== null && candidate.executionHostId !== undefined) {
    if (typeof candidate.executionHostId !== 'string') {
      throw new Error('invalid_whale_profile_project_path')
    }
    executionHostId = normalizeExecutionHostId(candidate.executionHostId)
    if (!executionHostId) {
      throw new Error('invalid_whale_profile_project_path')
    }
  }
  return {
    path,
    connectionId:
      typeof candidate.connectionId === 'string' ? candidate.connectionId.trim() || null : null,
    executionHostId,
    excludeProfileId:
      typeof candidate.excludeProfileId === 'string'
        ? candidate.excludeProfileId.trim() || null
        : null
  }
}

function orgIdFromUnknown(args: unknown): string {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_whale_profile_org_selection')
  }
  const orgId = (args as SelectWhaleProfileOrgArgs).orgId?.trim()
  if (!orgId) {
    throw new Error('invalid_whale_profile_org_selection')
  }
  return orgId
}

function createCloudLinkedProfileArgsFromUnknown(args: unknown): CreateCloudLinkedWhaleProfileArgs {
  if (!args || typeof args !== 'object') {
    return {}
  }
  const candidate = args as CreateCloudLinkedWhaleProfileArgs
  const orgId = typeof candidate.orgId === 'string' ? candidate.orgId.trim() : undefined
  const name = typeof candidate.name === 'string' ? candidate.name.trim() : undefined
  return {
    ...(orgId ? { orgId } : {}),
    ...(name ? { name } : {})
  }
}

async function runBeforeProfileRelaunch(
  options: RegisterWhaleProfileHandlersOptions
): Promise<void> {
  try {
    // The active profile or its writer already changed before this hook.
    options.onRelaunchCommitted?.()
    await options.onBeforeRelaunch?.()
  } catch (error) {
    console.warn(
      '[whale-profiles] Pre-relaunch cleanup failed; continuing profile switch:',
      error instanceof Error ? error.name : typeof error
    )
  }
}

export function registerWhaleProfileActionHandlers(
  store: Store,
  whaleAccount: WhaleAccountService,
  options: RegisterWhaleProfileHandlersOptions = {},
  ipc: IpcHandleRegistrar = ipcMain
): void {
  function initializeProfile(id: string): Promise<void> {
    const settings = store.getSettings()
    return initializeNewWhaleProfileState(
      id,
      settings.telemetry,
      getProfileUserDataPath(),
      settings
    )
  }

  ipc.handle(
    'whaleProfiles:createLocal',
    async (_event, args?: CreateLocalWhaleProfileArgs): Promise<CreateLocalWhaleProfileResult> => {
      if (isSignInRequiredByManagedPolicy()) {
        throw new Error('local_profile_disabled_by_managed_policy')
      }
      return createLocalWhaleProfile(args, getProfileUserDataPath(), initializeProfile)
    }
  )

  ipc.handle(
    'whaleProfiles:switch',
    async (event, args: SwitchWhaleProfileArgs): Promise<SwitchWhaleProfileResult> => {
      const profileId = profileIdFromArgs(args)
      const current = getWhaleProfileListState()
      if (profileId === current.activeProfileId) {
        return { status: 'already-active' }
      }
      if (isSignInRequiredByManagedPolicy()) {
        const target = current.profiles.find((profile) => profile.id === profileId)
        if (!target || target.kind === 'local' || !target.cloud) {
          throw new Error('local_profile_disabled_by_managed_policy')
        }
      }

      // Flush the source profile before switching the startup index; keep its writer alive through relaunch cleanup.
      await flushActiveProfileBeforeRelaunch(store)
      setActiveWhaleProfile(profileId)
      await runBeforeProfileRelaunch(options)

      return {
        status: scheduleProfileRelaunch('profile-switch', event.sender, 'profile-switched')
      }
    }
  )

  ipc.handle(
    'whaleProfiles:transferProject',
    async (
      event,
      rawArgs: TransferWhaleProfileProjectArgs
    ): Promise<TransferWhaleProfileProjectResult> => {
      const args = transferProjectArgsFromUnknown(rawArgs)
      const current = getWhaleProfileListState()
      if (args.targetProfileId === current.activeProfileId) {
        throw new Error('active_target_whale_profile_transfer_requires_relaunch')
      }
      if (args.mode === 'move' && args.sourceProfileId === current.activeProfileId) {
        // Finish transfer before relaunch side effects so validation failure cannot strand the app quitting.
        const result = await transferActiveProfileProject(
          args,
          getProfileUserDataPath(),
          store,
          async () => {
            await runBeforeProfileRelaunch(options)
            scheduleProfileRelaunch('profile-transfer', event.sender)
          }
        )
        if (result.status === 'transferred') {
          await runBeforeProfileRelaunch(options)
          let appExit: WhaleProfileAppExit
          try {
            setActiveWhaleProfile(args.targetProfileId)
          } finally {
            // The source has already changed and its writer cannot resume.
            appExit = scheduleProfileRelaunch('profile-transfer', event.sender, 'project-moved')
          }
          return { ...result, appExit }
        }
        return result
      }
      if (args.sourceProfileId !== current.activeProfileId) {
        await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
        return transferWhaleProfileProject(args, getProfileUserDataPath())
      }
      const maintenance = await flushActiveProfileBeforeFileMutation(store)
      try {
        return transferWhaleProfileProject(args, getProfileUserDataPath())
      } finally {
        await maintenance.resume()
      }
    }
  )

  ipc.handle(
    'whaleProfiles:findProjectProfiles',
    (_event, rawArgs: FindWhaleProfileProjectsByPathArgs): FindWhaleProfileProjectsByPathResult =>
      findWhaleProfileProjectsByPath(
        findProjectsByPathArgsFromUnknown(rawArgs),
        getProfileUserDataPath()
      )
  )

  ipc.handle('whaleProfiles:connectCurrent', (): Promise<ConnectCurrentWhaleProfileResult> =>
    whaleAccount.connect()
  )

  ipc.handle('whaleProfiles:cancelSignIn', (): void => cancelWhaleCloudSignIn())

  ipc.handle(
    'whaleProfiles:createCloudLinked',
    async (
      _event,
      rawArgs?: CreateCloudLinkedWhaleProfileArgs
    ): Promise<CreateCloudLinkedWhaleProfileResult> =>
      whaleAccount.createCloudLinked(
        createCloudLinkedProfileArgsFromUnknown(rawArgs),
        initializeProfile
      )
  )

  ipc.handle('whaleProfiles:refreshAuth', (): Promise<RefreshCurrentWhaleProfileAuthResult> =>
    whaleAccount.refreshAuth()
  )

  ipc.handle('whaleProfiles:signOutCurrent', (): Promise<SignOutCurrentWhaleProfileResult> =>
    whaleAccount.signOut()
  )

  ipc.handle(
    'whaleProfiles:selectOrg',
    async (_event, rawArgs: SelectWhaleProfileOrgArgs): Promise<SelectWhaleProfileOrgResult> =>
      whaleAccount.selectOrg(orgIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'whaleProfiles:openCloudConsole',
    async (_event, rawArgs: unknown): Promise<WhaleCloudConsoleOpenResult> => {
      const section =
        typeof rawArgs === 'object' && rawArgs !== null && 'section' in rawArgs
          ? rawArgs.section
          : undefined
      if (!isWhaleCloudConsoleSection(section)) {
        return { status: 'failed', error: 'invalid_whale_cloud_console_section' }
      }
      return whaleAccount.openConsole(section)
    }
  )
}
