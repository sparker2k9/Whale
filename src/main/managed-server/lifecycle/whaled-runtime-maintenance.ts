import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type {
  WhaledManagedDeployResult,
  WhaledManagedPastLiveTerminals
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'

import { materializeWhaledArtifact } from '../../whaled/artifact-slots/whaled-artifact-materializer'
import { holdWslForSshUpgrade } from '../../wsl/execution/wsl-ssh-upgrade-hold'
import { wakeAlreadyActiveWhaled } from './whaled-already-active-wake'
import {
  clearManagedWhaledUpdateDeferral,
  recordManagedWhaledUpdateDeferral
} from './whaled-managed-update-deferrals'

import {
  isForceableWhaledDeferral,
  managedWhaledSlot,
  probeManagedWhaledReadiness,
  resolveLinkedWhaledContext
} from './whaled-managed-runtime-context'

import type { requireManagedWhaledEnvironment } from './whaled-managed-runtime-context'

import type { WhaledRemoteContext } from '../install/whaled-remote-context'
import { deployWhaled } from '../install/whaled-remote-deploy'
import type { WhaledDeployOptions } from '../install/whaled-remote-deploy'
import type { WhaledUpdateForce } from '../activation/whaled-update-plan'
import { WHALED_ACTIVATION_POLICY_REFUSED_CODE } from '../activation/whaled-installed-activation'
import {
  pruneManagedWhaledVersions,
  pruneSupersededWhaledCandidates
} from './whaled-managed-version-gc'

import { clearWhaledUpdateFailedThisLaunch } from './whaled-managed-update-failure-memory'
import {
  admitConfirmedIncumbent,
  admitWhaledRecordForIntent,
  managedWhaledUpdateForce
} from './whaled-managed-update-decision'
import { collectManagedTerminalCensus } from './whaled-terminal-census-client'
import { updateTerminalCounts } from '../activation/whaled-fenced-stop'
import { refreshMaintainedWhaledPairing } from './whaled-maintenance-pairing-refresh'
import type { LifecycleArgs } from './whaled-managed-lifecycle'
import { withManagedWhaledLifecycle, followLaunchedServerPort } from './whaled-managed-lifecycle'

export async function updateManagedWhaledEnvironment(
  userDataPath: string,
  args: LifecycleArgs & {
    force?: boolean
    pastLiveTerminals?: WhaledManagedPastLiveTerminals
    endInProcessTerminals?: boolean
  }
): Promise<WhaledManagedDeployResult> {
  const { pastLiveTerminals } = args
  // Update anyway keeps Update's version admission even if a caller also passed force.
  const intent = args.force && !pastLiveTerminals ? 'force' : 'update'
  return await withManagedWhaledLifecycle(userDataPath, args.selector, async (managed) => {
    const admitIntent = admitWhaledRecordForIntent(intent, getAppEnvironment().getVersion())
    // Checked under the host fence: another desktop may have activated a build since the confirm.
    const admitRecord: NonNullable<WhaledDeployOptions['admitRecord']> = pastLiveTerminals
      ? admitConfirmedIncumbent(admitIntent, pastLiveTerminals.incumbentVersion)
      : admitIntent
    // A confirmed uncounted census needs full force, which still requires proof no daemon is running.
    const force = managedWhaledUpdateForce(args)
    const result = await runManagedWhaledUpdate(
      userDataPath,
      managed,
      await resolveLinkedWhaledContext(managed.environment, managed.deployment, args.signal),
      { signal: args.signal, force, admitRecord }
    )
    // A completed manual update clears automatic failure suppression; deferred attempts do not.
    if (result.outcome !== 'deferred') {
      clearWhaledUpdateFailedThisLaunch({ kind: 'ssh', id: managed.deployment.sshTargetId })
    }
    return result
  })
}

export async function runManagedWhaledUpdate(
  userDataPath: string,
  { environment, deployment }: Awaited<ReturnType<typeof requireManagedWhaledEnvironment>>,
  context: WhaledRemoteContext,
  args: {
    force?: WhaledUpdateForce
    signal?: AbortSignal
    localWhaledDir?: string
    admitRecord?: WhaledDeployOptions['admitRecord']
  }
): Promise<WhaledManagedDeployResult> {
  const { signal } = args
  // Windows can idle out a loopback WSL distro mid-upload; keep it running for this update.
  const hold = await holdWslForSshUpgrade(context, signal)
  try {
    signal?.throwIfAborted()
    const { countFirst, ...recount } = updateTerminalCounts((options) =>
      collectManagedTerminalCensus(
        userDataPath,
        environment,
        context.activationRecord,
        undefined,
        options
      )
    )
    const census = await countFirst()
    const localWhaledDir =
      args.localWhaledDir ?? (await materializeWhaledArtifact(context.serverTarget, { signal }))
    const slot = managedWhaledSlot(context, deployment.remotePort, signal)
    const result = await deployWhaled({
      ...slot,
      localWhaledDir,
      target: context.serverTarget,
      census,
      ...recount,
      censusRecord: context.activationRecord,
      force: args.force,
      appVersion: getAppEnvironment().getVersion(),
      ...(args.admitRecord ? { admitRecord: args.admitRecord } : {})
    })
    if (result.outcome === 'installed-not-activated') {
      const deferral = {
        outcome: 'deferred' as const,
        candidateVersion: result.fullVersion,
        code: result.code,
        reason: result.reason,
        ...(result.liveTerminals !== undefined ? { liveTerminals: result.liveTerminals } : {}),
        // Force may override policy deferrals, including a newer host build.
        forceable:
          isForceableWhaledDeferral(result) || result.code === WHALED_ACTIVATION_POLICY_REFUSED_CODE
      }
      // Policy refusal is final for this host, not a transient update to retry.
      if (result.code !== WHALED_ACTIVATION_POLICY_REFUSED_CODE) {
        recordManagedWhaledUpdateDeferral(environment.id, deferral, context.activationRecord)
      }
      await pruneSupersededWhaledCandidates(slot, context.serverTarget, result.fullVersion)
      return deferral
    }
    clearManagedWhaledUpdateDeferral(environment.id)
    const alreadyActive = result.outcome === 'already-active'
    const managed = { environmentId: environment.id, hostLabel: context.target.label }
    const started = alreadyActive && (await wakeAlreadyActiveWhaled(slot, managed))
    const readiness = await probeManagedWhaledReadiness(
      context,
      localWhaledDir,
      result.fullVersion,
      signal
    )
    await pruneManagedWhaledVersions({
      slot,
      serverTarget: context.serverTarget,
      activeVersion: result.fullVersion,
      readiness
    })
    const updated = await refreshMaintainedWhaledPairing(userDataPath, environment.id, readiness)
    if (started || result.outcome !== 'already-active') {
      await followLaunchedServerPort(userDataPath, environment.id)
    }
    return {
      outcome: result.outcome === 'already-active' ? 'already-current' : 'updated',
      environment: redactRuntimeEnvironment(updated),
      activeVersion: result.fullVersion
    }
  } finally {
    hold?.release()
  }
}
