import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import type { WhaledManagedPastLiveTerminals } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'
import type { WhaledUpdateForce } from '../activation/whaled-update-plan'
import {
  refuseWhaledHostDowngrade,
  type WhaledHostVersionRefusal
} from '../activation/whaled-host-version-admission'

export type ManagedWhaledAutoUpdateSkip =
  | 'current'
  | 'no-template'
  | 'rolled-back'
  | 'failed-before'
  | 'migrating'
  | WhaledHostVersionRefusal

/** Connect honors all skips; Update retries local failures/rollbacks; Force also lifts version skips. */
export type WhaledUpdateIntent = 'connect' | 'update' | 'force'

export type ManagedWhaledAutoUpdatePlan =
  | { action: 'update' }
  | { action: 'skip'; reason: ManagedWhaledAutoUpdateSkip }

export function planManagedWhaledAutoUpdate(input: {
  record: WhaledActivationRecord
  candidateVersion: string | null
  appVersion: string
  failedBefore: boolean
}): ManagedWhaledAutoUpdatePlan {
  const { record, candidateVersion } = input
  if (!candidateVersion) {
    return { action: 'skip', reason: 'no-template' }
  }
  if (record.active === candidateVersion) {
    return { action: 'skip', reason: 'current' }
  }
  if (record.rolledBackFrom === candidateVersion) {
    return { action: 'skip', reason: 'rolled-back' }
  }
  const refusal = refuseWhaledHostDowngrade(record, candidateVersion, input.appVersion)
  if (refusal) {
    return { action: 'skip', reason: refusal }
  }
  // A stopped host has no serving fallback; retry even after a prior failed attempt.
  if (record.active === null && record.previous !== null) {
    return { action: 'update' }
  }
  return input.failedBefore ? { action: 'skip', reason: 'failed-before' } : { action: 'update' }
}

export function planWhaledUpdateForIntent(
  intent: WhaledUpdateIntent,
  input: Parameters<typeof planManagedWhaledAutoUpdate>[0]
): ManagedWhaledAutoUpdatePlan {
  if (intent === 'force') {
    return { action: 'update' }
  }
  if (intent === 'connect') {
    return planManagedWhaledAutoUpdate(input)
  }
  const { rolledBackFrom: _retried, ...record } = input.record
  return planManagedWhaledAutoUpdate({ ...input, record, failedBefore: false })
}

/** Full force over an uncounted census ends terminals whaled runs itself, so it needs a confirmation, never a bare force. */
export function managedWhaledUpdateForce(input: {
  force?: boolean
  pastLiveTerminals?: WhaledManagedPastLiveTerminals
  /** The caller confirmed terminals whaled runs itself end, as CLI `--force --yes` does. */
  endInProcessTerminals?: boolean
}): WhaledUpdateForce | undefined {
  if (input.pastLiveTerminals) {
    return input.pastLiveTerminals.uncounted ? true : 'live-terminals'
  }
  if (!input.force) {
    return input.force
  }
  return input.endInProcessTerminals === true ? true : 'live-terminals'
}

export function admitWhaledRecordForIntent(
  intent: WhaledUpdateIntent,
  appVersion: string
): (record: WhaledActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    whaledUpdateSkipRefusal(
      planWhaledUpdateForIntent(intent, {
        record,
        candidateVersion,
        appVersion,
        failedBefore: false
      }),
      record,
      candidateVersion,
      appVersion
    )
}

export function whaledUpdateSkipRefusal(
  plan: ManagedWhaledAutoUpdatePlan,
  record: WhaledActivationRecord,
  candidateVersion: string,
  appVersion: string
): string | null {
  if (plan.action !== 'skip' || plan.reason === 'current') {
    return null
  }
  return plan.reason === 'rolled-back'
    ? `This host's server rolled back from ${candidateVersion}, so a connect does not activate ` +
        'it again; choose Update or Force to retry it.'
    : `Whale ${record.activeAppVersion} last ran this host's server, newer than this ` +
        `Whale (${appVersion}). Update Whale to start it.`
}

/** Content hashes cannot order updates: compare Whale versions, or for legacy hosts offer only this desktop's previously deferred build. */
export function availableManagedWhaledUpdate(input: {
  record: WhaledActivationRecord
  candidateVersion: string | null
  appVersion: string
  /** The build this desktop's last Update or connect deferred on this host. */
  deferredCandidateVersion: string | null
}): string | null {
  const { record, candidateVersion, appVersion } = input
  const hostAppVersion = record.activeAppVersion
  if (!candidateVersion || record.active === null || !isValidAppVersion(appVersion)) {
    return null
  }
  const ordered = hostAppVersion
    ? isValidAppVersion(hostAppVersion) && compareAppVersions(appVersion, hostAppVersion) >= 0
    : input.deferredCandidateVersion === candidateVersion
  if (!ordered) {
    return null
  }
  // Connect rules: a build the user rolled back from is not advertised again.
  const plan = planManagedWhaledAutoUpdate({
    record,
    candidateVersion,
    appVersion,
    failedBefore: false
  })
  return plan.action === 'update' ? candidateVersion : null
}

/** Update anyway was confirmed over one incumbent build; a build activated since then voids it. */
export function admitConfirmedIncumbent(
  admit: (record: WhaledActivationRecord, candidateVersion: string) => string | null,
  incumbentVersion: string | null
): (record: WhaledActivationRecord, candidateVersion: string) => string | null {
  return (record, candidateVersion) =>
    record.active !== incumbentVersion
      ? "This host's server changed since the update was confirmed. Review it and update again."
      : admit(record, candidateVersion)
}
