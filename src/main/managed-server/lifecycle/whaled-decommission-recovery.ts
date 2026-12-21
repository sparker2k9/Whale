import { writeWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import type { WhaledActivationRecoveryResult } from '../activation/whaled-activation-recovery'
import type { WhaledDecommissionRecoveryPlan } from './whaled-decommission-transaction'
import { recoverFencedWhaledStop, settleWhaledDecommissionStop } from './whaled-decommission-stop'
import {
  whaledLivenessProbeCommand,
  whaledLivenessProvenExited,
  parseWhaledLiveness
} from '../install/whaled-remote-launch'
import { execWhaledRemote } from '../install/whaled-remote-runtime-control'
import {
  ensureWhaledSlotServing,
  whaledSlotDir,
  resolveWhaledSlotIdentity,
  type WhaledSlotOptions
} from '../activation/whaled-recovery-slot'

/** Only proven exit clears an interrupted decommission journal. */
export async function reconcileWhaledDecommission(
  options: WhaledSlotOptions,
  plan: WhaledDecommissionRecoveryPlan
): Promise<WhaledActivationRecoveryResult> {
  if (plan.action === 'keep-serving') {
    const identity = await resolveWhaledSlotIdentity(options, plan.version)
    return {
      outcome: 'recovered',
      resolution: 'restored-incumbent',
      activeVersion: plan.version,
      readiness: await ensureWhaledSlotServing(options, identity)
    }
  }
  if (plan.action === 'resume-stop') {
    const settlement = await (plan.request.schemaVersion === 2
      ? recoverFencedWhaledStop(options, plan.request)
      : settleWhaledDecommissionStop(options, plan.request))
    if (settlement.state === 'unsettled') {
      return {
        outcome: 'refused',
        verdict: settlement.verdict,
        code: 'whaled_recovery_decommission_unsettled',
        reason: settlement.reason
      }
    }
    if (settlement.state === 'withdrawn') {
      return reconcileWhaledDecommission(options, {
        action: 'keep-serving',
        version: plan.request.version
      })
    }
    return reconcileWhaledDecommission(options, {
      action: 'confirm-decommissioned',
      version: plan.request.version,
      record: plan.record
    })
  }
  // Live or unanswered slots retain the fence; only proven exit permits commit.
  const liveness = parseWhaledLiveness(
    await execWhaledRemote(
      options,
      whaledLivenessProbeCommand(options.host, whaledSlotDir(options, plan.version))
    )
  )
  if (!whaledLivenessProvenExited(liveness)) {
    return {
      outcome: 'refused',
      verdict: liveness === 'LIVE' ? 'live' : 'unverifiable',
      code: 'whaled_recovery_decommissioned_slot_not_exited',
      reason: `whaled ${plan.version} is recorded as stopped but is ${liveness.toLowerCase()}.`
    }
  }
  if (plan.record) {
    await writeWhaledActivationRecord(options, plan.record)
  }
  return { outcome: 'recovered', resolution: 'committed', activeVersion: null, readiness: null }
}
