/** Reuse SSH update admission: keep newer, rolled-back or launch-rejected incumbents serving; fenced activation replans before committing. */
import {
  WHALED_HOST_NEWER_DEFERRAL_CODE,
  WHALED_UPDATE_WSL_MOVE_RUNNING_CODE,
  type WslHostDeferredUpdate,
  type WslHostPastLiveTerminals
} from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import { refuseWhaledHostDowngrade } from '../../managed-server/activation/whaled-host-version-admission'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record'
import { readWhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record-store'
import { readWhaledActivationTransaction } from '../../managed-server/activation/whaled-activation-transaction-store'
import { isWaitingWhaledUpdateDeferral } from '../../managed-server/lifecycle/whaled-managed-auto-update'
import {
  managedWhaledUpdateForce,
  whaledUpdateSkipRefusal,
  planWhaledUpdateForIntent,
  type ManagedWhaledAutoUpdatePlan,
  type WhaledUpdateIntent
} from '../../managed-server/lifecycle/whaled-managed-update-decision'
import {
  whaledUpdateFailureThisLaunch,
  recordWhaledUpdateFailedThisLaunch,
  type WhaledUpdateFailure,
  type WhaledUpdateFailureHost
} from '../../managed-server/lifecycle/whaled-managed-update-failure-memory'
import { WHALED_ACTIVATION_POLICY_REFUSED_CODE } from '../../managed-server/activation/whaled-installed-activation'
import {
  whaledSlotDir,
  slotProvenStopped,
  type WhaledSlotOptions
} from '../../managed-server/activation/whaled-recovery-slot'
import { adoptRunningWhaledVersion } from '../../managed-server/activation/whaled-running-version-adoption'
import type { WslWhaledLaunch } from './wsl-whaled-launch-contract'
import type { WhaledUpdateForce } from '../../managed-server/activation/whaled-update-plan'
import {
  isForceableWhaledDeferral,
  managedWhaledDeployPolicy
} from '../../managed-server/lifecycle/whaled-managed-runtime-context'
import type { WhaledTerminalCensus } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'

type WslWhaledReadyLaunch = Extract<WslWhaledLaunch, { outcome: 'ready' }>

export type WslWhaledUpdateAdmission =
  | {
      action: 'serve'
      version: string
      readiness: ServeReadiness
      deferredUpdate: WslHostDeferredUpdate | null
    }
  /** Another run holds the host fence; a later connect adopts or deploys. */
  | { action: 'defer'; deferredUpdate: WslHostDeferredUpdate }
  /** Deploy this app's build on this record. */
  | { action: 'deploy'; record: WhaledActivationRecord }

export async function admitWslWhaledUpdate(args: {
  slot: WhaledSlotOptions
  record: WhaledActivationRecord
  candidateVersion: string
  appVersion: string
  host: WhaledUpdateFailureHost
  intent: WhaledUpdateIntent
  /** A project move to this distro runs here: a redeploy would cut it off, even when forced. */
  moveRunning?: boolean
}): Promise<WslWhaledUpdateAdmission> {
  const { record, candidateVersion, appVersion } = args
  const incumbent = record.active
  if (!incumbent) {
    return { action: 'deploy', record }
  }
  const failure = whaledUpdateFailureThisLaunch(args.host)
  const plan = planWhaledUpdateForIntent(args.intent, {
    record,
    candidateVersion,
    appVersion,
    failedBefore: failure !== null
  })
  const heldForMove = args.moveRunning === true && plan.action === 'update'
  if (!heldForMove && (plan.action !== 'skip' || plan.reason === 'current')) {
    return { action: 'deploy', record }
  }
  const adopted = await adoptRunningWhaledVersion(args.slot, record, candidateVersion).catch(
    async (error: unknown) => {
      // An incumbent proven dead and unable to start has nothing to keep serving; deploy re-plans (#52171).
      const dir = (version: string): string => whaledSlotDir(args.slot, version)
      const stopped = await slotProvenStopped(args.slot, dir(incumbent), [
        dir(candidateVersion)
      ]).catch(() => false)
      if (!stopped) {
        throw error
      }
      return null
    }
  )
  if (!adopted) {
    // Nothing active any more: deploy on the record the wake read; its fenced admission re-plans.
    return { action: 'deploy', record: await readWhaledActivationRecord(args.slot) }
  }
  if ('outcome' in adopted) {
    const { candidateVersion: version, code, reason, forceable } = adopted
    return {
      action: 'defer',
      deferredUpdate: { candidateVersion: version, code, reason, forceable: forceable === true }
    }
  }
  return {
    action: 'serve',
    version: adopted.version,
    readiness: adopted.readiness,
    deferredUpdate:
      adopted.version === candidateVersion
        ? null
        : heldForMove
          ? {
              candidateVersion,
              code: WHALED_UPDATE_WSL_MOVE_RUNNING_CODE,
              reason:
                'A project is moving to this WSL host; its server updates once the move finishes.',
              forceable: false
            }
          : skippedUpdateHint(plan, failure, record, candidateVersion, appVersion)
  }
}

/** The launch an admission ends in, or the record to deploy on. */
export async function admitWslWhaledLaunch(
  args: Parameters<typeof admitWslWhaledUpdate>[0],
  distro: string,
  readyLaunch: (serving: {
    fullVersion: string
    readiness: ServeReadiness
  }) => Promise<WslWhaledReadyLaunch>
): Promise<WslWhaledLaunch | WhaledActivationRecord> {
  const admission = await admitWslWhaledUpdate(args)
  if (admission.action === 'deploy') {
    return admission.record
  }
  if (admission.action === 'defer') {
    return { outcome: 'deferred', distro, ...admission.deferredUpdate }
  }
  const ready = await readyLaunch({
    fullVersion: admission.version,
    readiness: admission.readiness
  })
  return admission.deferredUpdate ? { ...ready, deferredUpdate: admission.deferredUpdate } : ready
}

/** Offer Update/Force for retriable host deferrals; newer hosts get no hint because Update cannot change that refusal. */
function skippedUpdateHint(
  plan: ManagedWhaledAutoUpdatePlan,
  failure: WhaledUpdateFailure | null,
  record: WhaledActivationRecord,
  candidateVersion: string,
  appVersion: string
): WslHostDeferredUpdate | null {
  if (plan.action !== 'skip') {
    return null
  }
  if (plan.reason === 'failed-before' && failure) {
    return { candidateVersion, ...failure, forceable: true }
  }
  const refusal =
    plan.reason === 'rolled-back'
      ? whaledUpdateSkipRefusal(plan, record, candidateVersion, appVersion)
      : null
  return refusal
    ? {
        candidateVersion,
        code: WHALED_ACTIVATION_POLICY_REFUSED_CODE,
        reason: refusal,
        forceable: true
      }
    : null
}

/** Do not retry rejected/thrown incumbent updates this launch, matching SSH. Waits/policy refusals never attempted activation and record no failure. */
export function recordWslWhaledUpdateFailure(
  host: WhaledUpdateFailureHost,
  incumbentVersion: string | null,
  failure: WhaledUpdateFailure | null
): void {
  if (incumbentVersion && failure) {
    recordWhaledUpdateFailedThisLaunch(host, failure)
  }
}

export function wslWhaledDeferralFailure(deployed: {
  code: string
  reason: string
}): WhaledUpdateFailure | null {
  return isWaitingWhaledUpdateDeferral(deployed.code) ||
    deployed.code === WHALED_ACTIVATION_POLICY_REFUSED_CODE
    ? null
    : { code: deployed.code, reason: deployed.reason }
}

/** A policy refusal over a host a newer Whale runs gets its own code: an Update cannot pass it. */
export async function wslWhaledDeferralCode(
  slot: WhaledSlotOptions,
  deployed: { code: string; fullVersion: string },
  appVersion: string
): Promise<string> {
  if (deployed.code !== WHALED_ACTIVATION_POLICY_REFUSED_CODE) {
    return deployed.code
  }
  const record = await readWhaledActivationRecord(slot).catch(() => null)
  return record && refuseWhaledHostDowngrade(record, deployed.fullVersion, appVersion)
    ? WHALED_HOST_NEWER_DEFERRAL_CODE
    : deployed.code
}

/** The record only once the incumbent is back and no journal awaits recovery; else null. */
export async function readRestoredWslWhaledRecord(
  slot: WhaledSlotOptions,
  incumbent: string
): Promise<WhaledActivationRecord | null> {
  // Unreadable transaction state proves no restoration; preserve the rejection.
  if (await readWhaledActivationTransaction(slot).catch(() => true)) {
    return null
  }
  const record = await readWhaledActivationRecord(slot).catch(() => null)
  return record?.active === incumbent ? record : null
}

/**
 * Passing live terminals stays an Update (its admission keeps refusing a newer Whale's host) and
 * passes only a counted census; only a confirmed Update anyway passes an uncounted one, and plain
 * Force defers that back to the confirm.
 */
export function wslWhaledDeployForce(
  intent: WhaledUpdateIntent,
  pastLiveTerminals: WslHostPastLiveTerminals | undefined
): WhaledUpdateForce | undefined {
  if (pastLiveTerminals) {
    return managedWhaledUpdateForce({ pastLiveTerminals })
  }
  return intent === 'force' ? 'live-terminals' : undefined
}

/** SSH's deploy policy for this intent, with the force passing live terminals implies. */
export function wslWhaledDeployPolicy(
  ...[context, appVersion, intent, pastLiveTerminals]: Parameters<typeof managedWhaledDeployPolicy>
): ReturnType<typeof managedWhaledDeployPolicy> & { force: WhaledUpdateForce | undefined } {
  return {
    ...managedWhaledDeployPolicy(context, appVersion, intent, pastLiveTerminals),
    force: wslWhaledDeployForce(intent, pastLiveTerminals)
  }
}

/** A deferred deploy as the host row shows it, with whether its census counted no chats. */
export async function wslWhaledDeferredUpdate(
  slot: WhaledSlotOptions,
  deployed: { code: string; reason: string; fullVersion: string; forceable?: true },
  appVersion: string,
  incumbent: { version: string | null; census: WhaledTerminalCensus | undefined }
): Promise<WslHostDeferredUpdate> {
  return {
    candidateVersion: deployed.fullVersion,
    code: await wslWhaledDeferralCode(slot, deployed, appVersion),
    reason: deployed.reason,
    incumbentVersion: incumbent.version,
    forceable:
      isForceableWhaledDeferral(deployed) ||
      deployed.code === WHALED_ACTIVATION_POLICY_REFUSED_CODE,
    // Only a counted zero lets passing live terminals proceed; older servers report no chat count.
    ...(incumbent.census?.chatSessions === 0 ? { countedNoChats: true as const } : {}),
    ...(incumbent.census?.incumbentStopped ? { incumbentStopped: true as const } : {})
  }
}
