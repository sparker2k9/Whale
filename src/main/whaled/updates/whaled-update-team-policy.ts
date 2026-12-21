import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { RemoteServerUpdateSupport } from '../../../shared/remote-runtime/host-catalog/remote-server-update'
import { normalizeTagToVersion } from '../../../shared/updater/release-channel'
import { updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import type { DelayedUpdate, UpdateStatus } from '../../../shared/updater/update-status-types'
import {
  updaterCodedMessage,
  updaterFailureText
} from '../../../shared/updater/updater-failure-copy'
import {
  getActiveTeamCapabilities,
  onTeamCapabilitiesInvalidated
} from '../../whale-profiles/cloud-auth/active-team-capabilities'
import { getMainHttpClient } from '../../network/http-client'
import {
  getEmergencyUpdateFloor,
  watchEmergencyUpdateFloor
} from '../../updater/releases/updater-emergency-policy'
import {
  compareVersions,
  isPrereleaseVersion,
  isValidVersion
} from '../../updater/releases/updater-fallback'
import {
  applyEmergencyUpdateFloor,
  isTeamUpdatesDisabled,
  managesUpdates,
  releaseSelectionPolicy,
  validatePinnedInstallPolicy,
  type TeamUpdatePolicy
} from '../../updater/releases/updater-release-policy'
import {
  fetchWhaledReleasePublishedAtMs,
  fetchQualifyingWhaledReleases,
  isLowestMinimumReleaseExemption,
  type WhaledUpdatePolicyFetch
} from './whaled-release-age-policy'

export type { WhaledUpdatePolicyFetch } from './whaled-release-age-policy'

export const REMOTE_UPDATE_SERVER_POLICY_BLOCKED_CODE = 'remote_update_server_policy_blocked'

const POLICY_BLOCKED_STATUS_MESSAGE =
  "This server's administrator policy does not allow this update."

export type WhaledPinnedVersionVerdict =
  | 'allow'
  | 'blocked'
  | 'age-unknown'
  | { delayed: DelayedUpdate }

export function whaledTeamUpdatePolicy(appVersion: string): TeamUpdatePolicy | undefined {
  return applyEmergencyUpdateFloor(
    getActiveTeamCapabilities()?.teamPolicy,
    getEmergencyUpdateFloor(),
    appVersion
  )
}

export function watchWhaledEmergencyFloor(): () => void {
  let syncEmergencyFloor: ((governed: boolean) => void) | null = null
  const sync = (): void => {
    const governed = getActiveTeamCapabilities() !== undefined
    if (!syncEmergencyFloor && governed && hasAppEnvironment()) {
      syncEmergencyFloor = watchEmergencyUpdateFloor(() => undefined)
    }
    syncEmergencyFloor?.(governed)
  }
  const unsubscribe = onTeamCapabilitiesInvalidated(sync)
  sync()
  return () => {
    unsubscribe()
    syncEmergencyFloor?.(false)
  }
}

export function whaledPolicyErrorStatus(message: string): {
  message: string
  messageCode?: string
  retryable: boolean
} {
  if (message === REMOTE_UPDATE_SERVER_POLICY_BLOCKED_CODE) {
    return { message: POLICY_BLOCKED_STATUS_MESSAGE, retryable: false }
  }
  if (message === updaterFailureText('updateServerUnreachable')) {
    return { ...updaterCodedMessage('updateServerUnreachable'), retryable: true }
  }
  return { message, retryable: true }
}

export function whaledRemoteUpdateSupport(
  appVersion: string,
  availableSupport: RemoteServerUpdateSupport
): RemoteServerUpdateSupport {
  return isTeamUpdatesDisabled(whaledTeamUpdatePolicy(appVersion), appVersion)
    ? {
        installMode: availableSupport.installMode,
        automatic: false,
        reason: 'disabled-by-host-policy'
      }
    : availableSupport
}

function isNotNewerWhenEnabled(appVersion: string, normalized: string | undefined): boolean {
  return (
    !isTeamUpdatesDisabled(whaledTeamUpdatePolicy(appVersion), appVersion) &&
    normalized !== undefined &&
    isValidVersion(normalized) &&
    isValidVersion(appVersion) &&
    compareVersions(normalized, appVersion) <= 0
  )
}

export async function resolveWhaledPolicyCheckStatus(
  appVersion: string,
  targetTag: string,
  fetchFn: WhaledUpdatePolicyFetch | undefined,
  signal: AbortSignal
): Promise<UpdateStatus | null> {
  if (isNotNewerWhenEnabled(appVersion, normalizeTagToVersion(targetTag.trim()))) {
    return { state: 'not-available', userInitiated: true }
  }
  const verdict = await checkWhaledPinnedVersion(appVersion, targetTag, { fetch: fetchFn, signal })
  signal.throwIfAborted()
  if (verdict === 'allow') {
    return null
  }
  if (verdict === 'blocked') {
    throw new Error(REMOTE_UPDATE_SERVER_POLICY_BLOCKED_CODE)
  }
  if (verdict === 'age-unknown') {
    return {
      state: 'error',
      ...updaterCodedMessage('updateServerUnreachable'),
      retryable: true,
      userInitiated: true
    }
  }
  return { state: 'not-available', userInitiated: true, delayedUpdate: verdict.delayed }
}

export function assertWhaledPinnedVersionAllowed(
  appVersion: string,
  version: string | undefined
): void {
  const normalized = version?.trim() ? normalizeTagToVersion(version.trim()) : undefined
  if (isNotNewerWhenEnabled(appVersion, normalized)) {
    return
  }
  if (
    validatePinnedInstallPolicy(appVersion, normalized, {
      teamPolicy: getActiveTeamCapabilities()?.teamPolicy,
      emergencyFloor: getEmergencyUpdateFloor()
    }) !== 'allow'
  ) {
    throw new Error(REMOTE_UPDATE_SERVER_POLICY_BLOCKED_CODE)
  }
}

export async function assertWhaledInstallAllowed(
  appVersion: string,
  version: string,
  fetchFn: WhaledUpdatePolicyFetch | undefined,
  signal: AbortSignal
): Promise<void> {
  const verdict = await checkWhaledPinnedVersion(appVersion, version, { fetch: fetchFn, signal })
  signal.throwIfAborted()
  if (verdict === 'age-unknown') {
    throw new Error(updaterFailureText('updateServerUnreachable'))
  }
  if (verdict !== 'allow') {
    throw new Error(REMOTE_UPDATE_SERVER_POLICY_BLOCKED_CODE)
  }
}

export async function checkWhaledPinnedVersion(
  appVersion: string,
  version: string | undefined,
  options?: { fetch?: WhaledUpdatePolicyFetch; now?: () => number; signal?: AbortSignal }
): Promise<WhaledPinnedVersionVerdict> {
  const teamPolicy = getActiveTeamCapabilities()?.teamPolicy
  const emergencyFloor = getEmergencyUpdateFloor()
  const effectiveTeam = applyEmergencyUpdateFloor(teamPolicy, emergencyFloor, appVersion)
  if (!managesUpdates(effectiveTeam)) {
    return 'allow'
  }
  const normalized = version?.trim() ? normalizeTagToVersion(version.trim()) : undefined
  if (
    validatePinnedInstallPolicy(appVersion, normalized, { teamPolicy, emergencyFloor }) !==
      'allow' ||
    !normalized
  ) {
    return 'blocked'
  }
  const selection = releaseSelectionPolicy({
    team: effectiveTeam,
    variant: 'default',
    version: appVersion,
    includePrerelease: isPrereleaseVersion(normalized),
    memberChannel: null,
    ignoreDelay: false,
    getUpdateDelayDays: null
  })
  if (selection.delayDays <= 0) {
    return 'allow'
  }
  const fetchFn: WhaledUpdatePolicyFetch =
    options?.fetch ?? ((url, init) => getMainHttpClient().fetch(url, init))
  const delayMs = updateDelayDaysToMs(selection.delayDays)
  const cutoffMs = (options?.now ?? Date.now)() - delayMs
  const releases =
    selection.minimumVersion !== undefined
      ? await fetchQualifyingWhaledReleases(selection.includePrerelease, fetchFn, options?.signal)
      : undefined
  if (releases === null) {
    return 'age-unknown'
  }
  const publishedAtMs =
    releases?.find((entry) => compareVersions(entry.version, normalized) === 0)?.publishedAtMs ??
    (await fetchWhaledReleasePublishedAtMs(`v${normalized}`, fetchFn, options?.signal))
  if (publishedAtMs === null) {
    return 'age-unknown'
  }
  if (
    publishedAtMs <= cutoffMs ||
    (releases !== undefined &&
      selection.minimumVersion !== undefined &&
      isLowestMinimumReleaseExemption(
        releases,
        appVersion,
        selection.minimumVersion,
        normalized,
        cutoffMs
      ))
  ) {
    return 'allow'
  }
  return {
    delayed: {
      version: normalized,
      releasedAt: new Date(publishedAtMs).toISOString(),
      availableAt: new Date(publishedAtMs + delayMs).toISOString(),
      delayDays: selection.delayDays
    }
  }
}
