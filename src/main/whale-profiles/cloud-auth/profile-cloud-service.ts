import type {
  ConnectCurrentWhaleProfileResult,
  CreateCloudLinkedWhaleProfileArgs,
  CreateCloudLinkedWhaleProfileResult,
  WhaleProfileAuthStatus,
  SelectWhaleProfileOrgResult,
  SignOutCurrentWhaleProfileResult
} from '../../../shared/whale-profiles/whale-profiles'
import { ensureActiveWhaleProfile } from '../profile-index-store'
import { getWhaleCloudAuthConfig, isWhaleCloudDevAuthEnabled } from './profile-cloud-auth-config'
import {
  invalidateCloudSessionChanges,
  readCloudSession,
  signInCloudSession,
  signOutCloudSession
} from '../cloud-session/profile-cloud-session-owner'
import {
  createWhaleCloudProfile,
  exchangeWhaleCloudAuthCode,
  revokeWhaleCloudSession
} from './profile-cloud-client'
import { cloudSignInFailure } from './profile-cloud-request-error'
import { beginWhaleCloudPkceFlow, type WhaleCloudBrowserReturn } from './profile-cloud-pkce'
import { whaleCloudCallbackOutcomeOf } from './profile-cloud-callback-page'
import {
  createCloudLinkedWhaleProfileRecord,
  unlinkWhaleProfileFromCloud
} from './profile-cloud-index'
import { runWithFreshWhaleCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import {
  connectDevWhaleCloudProfile,
  createDevCloudLinkedWhaleProfile,
  selectDevWhaleCloudOrg
} from './profile-cloud-dev-service'
import { getWhaleProfileAuthStatusFromProfile } from './profile-cloud-auth-status'
import { selectCloudOrg } from '../cloud-org/profile-cloud-org-selection'
import {
  endWhaleCloudSignInProgress,
  setWhaleCloudSignInLink,
  startWhaleCloudSignInProgress
} from './profile-cloud-sign-in-progress'
import { clearRelayRegionPreferenceCache } from '../../runtime/mobile-cloud-relay/region-selection/relay-region-preference'

import './profile-cloud-capability-refresh'
import {
  commitExchangedCloudSession,
  type CloudSessionCommitGuards
} from '../cloud-session/profile-cloud-session-commit'
import * as connectAttempts from './profile-cloud-connect-attempts'
import { loadOrCreateHostInstallationId } from '../../runtime/hosts/platform-probe/host-descriptor'

function invalidateOutstandingCloudConnectAttempts(): number {
  const epoch = connectAttempts.supersedeCloudConnectAttempts()
  endWhaleCloudSignInProgress()
  return epoch
}

export function getCurrentWhaleProfileAuthStatus(userDataPath: string): WhaleProfileAuthStatus {
  return getWhaleProfileAuthStatusFromProfile(ensureActiveWhaleProfile(userDataPath), userDataPath)
}

export async function connectCurrentWhaleProfile(
  userDataPath: string,
  openBrowser: (url: string) => Promise<void>,
  mayCommit?: CloudSessionCommitGuards['mayCommit']
): Promise<ConnectCurrentWhaleProfileResult> {
  const active = ensureActiveWhaleProfile(userDataPath)
  if (isWhaleCloudDevAuthEnabled()) {
    const list = connectDevWhaleCloudProfile(active, userDataPath)
    return {
      status: 'connected',
      auth: getCurrentWhaleProfileAuthStatus(userDataPath),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  }

  const configState = getWhaleCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getWhaleProfileAuthStatusFromProfile(active, userDataPath)
    }
  }

  const attempt = connectAttempts.beginCloudConnectAttempt()
  const browserWait = new AbortController()
  startWhaleCloudSignInProgress(attempt, () => browserWait.abort())
  let respondToBrowser: WhaleCloudBrowserReturn['respond'] | undefined
  const finish = (result: ConnectCurrentWhaleProfileResult): ConnectCurrentWhaleProfileResult => {
    respondToBrowser?.(whaleCloudCallbackOutcomeOf(result))
    return result
  }
  try {
    const code = await beginWhaleCloudPkceFlow(configState.config, active.profile.id, {
      openBrowser,
      signal: browserWait.signal,
      onAuthorizeUrl: (link) => setWhaleCloudSignInLink(attempt, link)
    })
    respondToBrowser = code.respond
    // The browser came back, so its link is spent.
    setWhaleCloudSignInLink(attempt, null)
    if (connectAttempts.isCloudConnectAttemptSuperseded(attempt)) {
      return finish({ status: 'cancelled', auth: getCurrentWhaleProfileAuthStatus(userDataPath) })
    }
    const exchange = await exchangeWhaleCloudAuthCode(configState.config, {
      ...code,
      localProfileId: active.profile.id,
      // Created if missing: a first sign-in may come before anything else wrote it.
      machineId: await loadOrCreateHostInstallationId(userDataPath).catch(() => null)
    })
    const outcome = await commitExchangedCloudSession({
      config: configState.config,
      profileId: active.profile.id,
      userDataPath,
      attempt,
      exchange,
      guards: { mayCommit }
    })
    if (outcome.status === 'cancelled') {
      return finish({ status: 'cancelled', auth: getCurrentWhaleProfileAuthStatus(userDataPath) })
    }
    if (outcome.status === 'refused') {
      // The refusal's English, and its code when it has one.
      return finish({
        ...outcome,
        status: 'failed',
        auth: getCurrentWhaleProfileAuthStatus(userDataPath)
      })
    }
    return finish({
      status: 'connected',
      auth: getCurrentWhaleProfileAuthStatus(userDataPath),
      activeProfileId: outcome.list.activeProfileId,
      profiles: outcome.list.profiles
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (
      message === 'whale_cloud_auth_timeout' &&
      connectAttempts.isNewestCloudConnectAttempt(attempt)
    ) {
      return finish({ status: 'timed-out', auth: getCurrentWhaleProfileAuthStatus(userDataPath) })
    }
    if (
      message === 'whale_cloud_auth_timeout' ||
      message === 'whale_cloud_auth_denied' ||
      message === 'whale_cloud_auth_cancelled'
    ) {
      return finish({ status: 'cancelled', auth: getCurrentWhaleProfileAuthStatus(userDataPath) })
    }
    return finish({
      status: 'failed',
      auth: getCurrentWhaleProfileAuthStatus(userDataPath),
      ...cloudSignInFailure(error, message)
    })
  } finally {
    endWhaleCloudSignInProgress(attempt)
  }
}

export async function signOutCurrentWhaleProfile(
  userDataPath: string
): Promise<SignOutCurrentWhaleProfileResult> {
  // Pending browser sign-ins must not relink after explicit sign-out.
  const signOutEpoch = invalidateOutstandingCloudConnectAttempts()
  const active = ensureActiveWhaleProfile(userDataPath)
  const configState = getWhaleCloudAuthConfig()
  const session = readCloudSession(active.profile.id, userDataPath)
  // Fence before network I/O so in-flight refreshes cannot save after sign-out.
  invalidateCloudSessionChanges(active.profile.id, userDataPath)
  if (!isWhaleCloudDevAuthEnabled() && configState.configured && session.status === 'found') {
    await revokeWhaleCloudSession(configState.config, session.session).catch(() => undefined)
  }
  if (connectAttempts.cloudConnectLinkEpoch() > signOutEpoch) {
    const current = ensureActiveWhaleProfile(userDataPath)
    return {
      status: 'signed-out',
      auth: getCurrentWhaleProfileAuthStatus(userDataPath),
      activeProfileId: current.index.activeProfileId,
      profiles: current.index.profiles
    }
  }
  signOutCloudSession(active.profile.id, userDataPath)
  const list = unlinkWhaleProfileFromCloud(active.profile.id, userDataPath)
  try {
    clearRelayRegionPreferenceCache(userDataPath)
  } catch {
    // A leftover latency cache must not fail the sign-out itself.
  }
  return {
    status: 'signed-out',
    auth: getCurrentWhaleProfileAuthStatus(userDataPath),
    activeProfileId: list.activeProfileId,
    profiles: list.profiles
  }
}

export async function createCloudLinkedWhaleProfile(
  userDataPath: string,
  args: CreateCloudLinkedWhaleProfileArgs,
  initialize?: (profileId: string) => void | Promise<void>
): Promise<CreateCloudLinkedWhaleProfileResult> {
  const active = ensureActiveWhaleProfile(userDataPath)
  const currentAuth = () => getCurrentWhaleProfileAuthStatus(userDataPath)
  try {
    if (isWhaleCloudDevAuthEnabled()) {
      const result = await createDevCloudLinkedWhaleProfile(active, userDataPath, args, initialize)
      if (result.status !== 'created') {
        return {
          status: 'reconnect-required',
          auth: getWhaleProfileAuthStatusFromProfile(active, userDataPath)
        }
      }
      return {
        status: 'created',
        auth: currentAuth(),
        ...result.list
      }
    }

    const configState = getWhaleCloudAuthConfig()
    if (!configState.configured) {
      return {
        status: 'unconfigured',
        auth: getWhaleProfileAuthStatusFromProfile(active, userDataPath)
      }
    }

    const operation = await runWithFreshWhaleCloudSession(
      configState.config,
      active,
      userDataPath,
      (session) => createWhaleCloudProfile(configState.config, session, args)
    )
    if (operation.status !== 'ok') {
      return { status: 'reconnect-required', auth: currentAuth() }
    }
    const created = operation.value
    const list = await createCloudLinkedWhaleProfileRecord(
      created.cloud,
      { name: args.name, capabilities: created.capabilities },
      userDataPath,
      (profileId) => signInCloudSession(profileId, userDataPath, created),
      initialize
    )
    return {
      status: 'created',
      auth: currentAuth(),
      ...list
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: currentAuth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function selectCurrentWhaleProfileOrg(
  userDataPath: string,
  orgId: string
): Promise<SelectWhaleProfileOrgResult> {
  const active = ensureActiveWhaleProfile(userDataPath)
  const currentAuth = () => getCurrentWhaleProfileAuthStatus(userDataPath)
  if (isWhaleCloudDevAuthEnabled()) {
    const result = selectDevWhaleCloudOrg(active, userDataPath, orgId)
    if (result.status !== 'updated') {
      return {
        status: 'reconnect-required',
        auth: getWhaleProfileAuthStatusFromProfile(active, userDataPath)
      }
    }
    return {
      status: 'selected',
      auth: currentAuth(),
      activeProfileId: result.list.activeProfileId,
      profiles: result.list.profiles
    }
  }

  const configState = getWhaleCloudAuthConfig()
  if (!configState.configured) {
    return {
      status: 'unconfigured',
      auth: getWhaleProfileAuthStatusFromProfile(active, userDataPath)
    }
  }
  try {
    const list = await selectCloudOrg({
      config: configState.config,
      active,
      userDataPath,
      orgId
    })
    if (!list) {
      return { status: 'reconnect-required', auth: currentAuth() }
    }
    return {
      status: 'selected',
      auth: currentAuth(),
      activeProfileId: list.activeProfileId,
      profiles: list.profiles
    }
  } catch (error) {
    return {
      status: 'failed',
      auth: currentAuth(),
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
