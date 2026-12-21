import { compareAppVersions, isValidAppVersion } from '../app-lifecycle/identity/app-version'
import type { WhaleCloudCapabilities } from './whale-cloud-capabilities'
import type { WhaleProfileAuthStatus } from './whale-profiles'

import type { WhaleCloudTeamPolicy } from './whale-cloud-team-policy-schema'

export type { RequiredPluginRule, WhaleCloudTeamPolicy } from './whale-cloud-team-policy-schema'

export const WHALE_CLOUD_TEAM_SETTINGS = 'team_settings'
export const WHALE_CLOUD_DESKTOP_REPORTING = 'desktop.deviceReporting'

export const WHALE_CLOUD_TEAM_POLICY_FLAGS = {
  mobileRelay: 'relay.use',
  bots: 'desktop.bots',
  computerUse: 'desktop.computerUse',
  browserUse: 'desktop.browserUse',
  browserCookieImport: 'browser.cookieImport',
  browserPasswordImport: 'browser.passwordImport',
  browserAgentCookieAccess: 'browser.agentCookieAccess',
  keepAwake: 'desktop.keepAwake',
  artifactSharing: 'artifacts.share',
  plugins: 'desktop.plugins',
  officialPlugins: 'plugins.official',
  communityPlugins: 'plugins.community',
  allowMemberSources: 'plugins.memberSources'
} as const

export type WhaleCloudTeamFeatureFlag =
  (typeof WHALE_CLOUD_TEAM_POLICY_FLAGS)[keyof typeof WHALE_CLOUD_TEAM_POLICY_FLAGS]

export function getGoverningTeamCapabilities(
  capabilities: WhaleCloudCapabilities | undefined
): WhaleCloudCapabilities | undefined {
  return capabilities?.flags?.[WHALE_CLOUD_TEAM_SETTINGS] === true &&
    capabilities.teamPolicy?.orgIds?.length
    ? capabilities
    : undefined
}

export function getDesktopReportingOrgIds(
  capabilities: WhaleCloudCapabilities | undefined
): string[] {
  if (capabilities?.flags[WHALE_CLOUD_DESKTOP_REPORTING] !== true) {
    return []
  }
  const policy = getGoverningTeamCapabilities(capabilities)?.teamPolicy
  return policy?.reportingOrgIds?.filter((id) => policy.orgIds.includes(id)) ?? []
}

export function isWhaleCloudTeamFeatureBlocked(
  auth: WhaleProfileAuthStatus | null,
  flag: WhaleCloudTeamFeatureFlag
): boolean {
  return getWhaleCloudTeamCapabilities(auth)?.flags[flag] === false
}

export function getWhaleCloudTeamCapabilities(
  auth: WhaleProfileAuthStatus | null
): WhaleCloudCapabilities | undefined {
  return auth?.state === 'connected' && auth.cloud
    ? getGoverningTeamCapabilities(auth.capabilities)
    : undefined
}

/**
 * Whether the client is below the team policy's minimumVersion and must take the
 * required update even when local automatic updates are Off or disableUpdates is set.
 */
export function teamRequiresMinimumUpdateFor(
  policy: Pick<WhaleCloudTeamPolicy, 'minimumVersion'> | undefined,
  currentVersion: string | null
): boolean {
  return (
    policy?.minimumVersion !== undefined &&
    currentVersion !== null &&
    isValidAppVersion(currentVersion) &&
    compareAppVersions(currentVersion, policy.minimumVersion) < 0
  )
}

/**
 * Whether the team's disableUpdates veto applies to this client. Mirrors the main
 * process's isTeamUpdatesDisabled: a client below the policy's minimumVersion must
 * still be able to check for and take the required update.
 */
export function teamDisablesUpdatesFor(
  policy: Pick<WhaleCloudTeamPolicy, 'disableUpdates' | 'minimumVersion'> | undefined,
  currentVersion: string | null
): boolean {
  if (policy?.disableUpdates !== true) {
    return false
  }
  return !teamRequiresMinimumUpdateFor(policy, currentVersion)
}

export function managesUpdates(
  policy:
    | Pick<
        WhaleCloudTeamPolicy,
        'updateChannel' | 'updateDelayDays' | 'minimumVersion' | 'disableUpdates' | 'forceUpdates'
      >
    | undefined
): boolean {
  return (
    policy?.updateChannel !== undefined ||
    policy?.updateDelayDays !== undefined ||
    policy?.minimumVersion !== undefined ||
    policy?.disableUpdates === true ||
    policy?.forceUpdates === true
  )
}
