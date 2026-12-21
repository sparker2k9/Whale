import {
  endWhaledLaunchBlockStreaksOn,
  whaledRecoveryRefusalError
} from '../../managed-server/activation/whaled-launch-blocked'
import type { WslHostDeferredUpdate } from '../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { WslWhaledLaunch, WslWhaledDeployOptions } from './wsl-whaled-launch-contract'
/** D1/D2b/D8 reuse SSH installation, activation journals/fences and admission over wsl.exe. C5 pairs through the reported loopback port. */
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { WHALED_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import type { ServeReadiness } from '../../server/serve-readiness'
import { recoverInterruptedWhaledActivation } from '../../managed-server/activation/whaled-activation-recovery'
import { readWhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record-store'
import { materializeWhaledArtifact } from '../../whaled/artifact-slots/whaled-artifact-materializer'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import { whaledBoundPort } from '../../managed-server/lifecycle/whaled-managed-bound-port'
import { managedWhaledSlot } from '../../managed-server/lifecycle/whaled-managed-runtime-context'
import { isWaitingWhaledUpdateDeferral } from '../../managed-server/lifecycle/whaled-managed-auto-update'
import { clearWhaledUpdateFailedThisLaunch } from '../../managed-server/lifecycle/whaled-managed-update-failure-memory'
import type { WhaledUpdateIntent } from '../../managed-server/lifecycle/whaled-managed-update-decision'
import type { WhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record'
import { errorMessage } from '../../../shared/errors/error-message'
import { pruneWslWhaledVersionsUntilClean } from './wsl-whaled-version-gc-memo'
import { pruneSupersededWhaledCandidates } from '../../managed-server/lifecycle/whaled-managed-version-gc'
import { wakeAlreadyActiveWhaled } from '../../managed-server/lifecycle/whaled-already-active-wake'
import { WhaledActiveReadinessError } from '../../managed-server/activation/whaled-active-readiness'
import { WslDistroNotRunningError } from './wsl-whaled-connection-errors'
import { refuseUninstalled } from './wsl-whaled-install-refusal'
import {
  deployWhaled,
  type WhaledDeployOptions
} from '../../managed-server/install/whaled-remote-deploy'
import { isWslMoveUnderwayOnHost } from '../../persistence/moving-wsl-projects/orchestration/wsl-move-running-moves'
import { readLocalFullVersion } from '../../managed-server/install/remote-versioned-install'
import { createWslDistroHolder } from '../discovery/wsl-distro-holder'

import { defaultWslWhaledEnvironmentId, wslWhaledHostTarget } from './wsl-whaled-environment-id'
import { readWslDistroRegistryIdShared } from '../discovery/wsl-distro-registry-id'
import type { WslWhaledHostTarget } from './wsl-whaled-host-target'
import { createWslWhaledHostTransport } from './wsl-whaled-host-transport'
import { holdWslDistroWithContext } from './wsl-whaled-held-context'
import { deployWslWhaledWithOneFence } from './wsl-whaled-one-fence-deploy'
import { removeFailedFreshWslWhaledInstall } from './wsl-whaled-failed-install-removal'
import {
  probeWslActiveWhaled,
  readWslWhaledPid,
  type WslWhaledLaunchMode
} from './wsl-whaled-active-probe'
import { relaunchAsWslHost } from './wsl-whaled-host-relaunch'
import { wslWhaledConnectStateHints } from './wsl-whaled-connect-state-snapshot'
import { readWslWhaledIncumbent, type WslWhaledIncumbent } from './wsl-whaled-incumbent'
import { adoptUnrecordedWslWhaled } from './wsl-whaled-instance-adoption'
import {
  admitWslWhaledLaunch,
  readRestoredWslWhaledRecord,
  recordWslWhaledUpdateFailure,
  wslWhaledDeferredUpdate,
  wslWhaledDeferralFailure,
  wslWhaledDeployPolicy
} from './wsl-whaled-update-admission'
import { withOwnBuildLaunchEnv } from './wsl-whaled-own-build-launch-env'
import { WSL_NODE_RUNTIME_DOWNLOAD_BUDGET } from '../execution/wsl-node-runtime-download-budget'

/** Until the persisted deployment record (C7) assigns one, the environment is keyed per distro. */
export { defaultWslWhaledEnvironmentId }
const userDataPath = (): string => getAppEnvironment().getPath('userData')

export async function deployAndLaunchWslWhaled(
  distro: string,
  options: WslWhaledDeployOptions = {}
): Promise<WslWhaledLaunch> {
  const name = distro.trim()
  if (!name) {
    throw new Error('A WSL distro name is required')
  }
  const target = wslWhaledHostTarget(name, options)
  const conn = options.createTransport?.(target) ?? createWslWhaledHostTransport({ target })
  try {
    return await launchOverTransport(name, target, conn, options)
  } finally {
    conn.dispose?.()
  }
}

async function launchOverTransport(
  name: string,
  target: WslWhaledHostTarget,
  transport: WhaledHostTransport,
  options: WslWhaledDeployOptions
): Promise<WslWhaledLaunch> {
  const { signal } = options
  let ownBuildVersion: string | null = null
  // Set by the serving probe; readyLaunch reads the pid itself for any other version.
  let probed: { fullVersion: string; pid: number | null } | null = null
  const conn = withOwnBuildLaunchEnv(transport, () => ownBuildVersion)
  // Acquire a holder before launch or WSL can idle-stop whaled's distro.
  const holder = options.holder ?? createWslDistroHolder({ userDataPath: userDataPath() })
  // Read GUID alongside deploy; failure leaves the record without one.
  const distroId = (options.readRegistryId ?? readWslDistroRegistryIdShared)(name).catch(() => null)
  // No starting-distro stage: the Add boots a cold distro and says so before this; holding one never boots it.
  const first = await holdWslDistroWithContext(name, target, conn, holder, options)
  const { connectState, launchIdentity } = first
  let context = first.context
  const hints = wslWhaledConnectStateHints(connectState, context.activationRecord)
  const slot = managedWhaledSlot(context, WHALED_MANAGED_REMOTE_PORT, signal)
  const recovery = await recoverInterruptedWhaledActivation(slot, connectState ?? undefined)
  if (recovery.outcome === 'pending' || recovery.outcome === 'refused') {
    // A guard refusal keeps its verdict, so a lasting one ends the retry ladder.
    throw whaledRecoveryRefusalError(recovery)
  }
  if (recovery.outcome === 'recovered') {
    context = { ...context, activationRecord: await readWhaledActivationRecord(slot) }
  }
  // Adopt unrecorded whaled before deploy/wake or its instance lock blocks launch.
  const adoption = await adoptUnrecordedWslWhaled(
    slot,
    context.activationRecord,
    undefined,
    hints.instanceLock(context.activationRecord)
  )
  if (adoption.outcome === 'adopted') {
    context = { ...context, activationRecord: adoption.record }
  }
  await refuseUninstalled(name, options, holder, launchIdentity, context)
  options.onStage?.('installing-server')
  const localWhaledDir = await materializeWhaledArtifact(context.serverTarget, {
    signal,
    trustVerificationRecord: true,
    ...(options.templateDir ? { templateDir: options.templateDir } : {})
  })
  const appVersion = getAppEnvironment().getVersion()
  const candidateVersion = readLocalFullVersion(localWhaledDir)
  ownBuildVersion = candidateVersion
  const failureHost = { kind: 'wsl', id: target.id } as const
  const intent = options.intent ?? 'connect'
  const admit = (record: WhaledActivationRecord, admitIntent: WhaledUpdateIntent) =>
    admitWslWhaledLaunch(
      {
        slot,
        record,
        candidateVersion,
        appVersion,
        host: failureHost,
        intent: admitIntent,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name)
      },
      name,
      readyLaunch
    )
  const admitted = await admit(context.activationRecord, intent)
  if ('outcome' in admitted) {
    return admitted
  }
  context = { ...context, activationRecord: admitted }
  const incumbentVersion = context.activationRecord.active
  // Only version changes need incumbent census; same-version connects deploy as no-ops.
  const incumbent: WslWhaledIncumbent | null =
    incumbentVersion && incumbentVersion !== candidateVersion
      ? await (options.readIncumbent ?? readWslWhaledIncumbent)({
          context,
          slot,
          paired: options.pairedOffer ?? null,
          candidateVersion
        })
      : null
  const deployOnce = (extra: Partial<WhaledDeployOptions>) =>
    deployWhaled({
      ...slot,
      conn,
      localWhaledDir,
      target: context.serverTarget,
      ...wslWhaledDeployPolicy(context, appVersion, intent, options.pastLiveTerminals),
      ...(incumbent
        ? {
            census: incumbent.census,
            recountCensus: incumbent.recount,
            releaseIncumbentAdmission: incumbent.releaseAdmission
          }
        : {}),
      appVersion,
      recordedNodeRuntimeProbe: true,
      localWslHost: true,
      nodeRuntimeDownload: WSL_NODE_RUNTIME_DOWNLOAD_BUDGET,
      onInstallLockWait: options.onInstallLockWait,
      ...extra
    }).catch((error: unknown) => {
      if (!signal?.aborted) {
        recordWslWhaledUpdateFailure(failureHost, incumbentVersion, {
          code: 'whaled_update_failed',
          reason: errorMessage(error)
        })
      }
      throw error
    })
  const { deployed, woken } = await deployWslWhaledWithOneFence(
    slot,
    deployOnce,
    hints.deployPreRead(context.activationRecord)
  )
  if (deployed.outcome === 'installed-not-activated') {
    await removeFailedFreshWslWhaledInstall(slot, deployed)
    const failure = wslWhaledDeferralFailure(deployed)
    recordWslWhaledUpdateFailure(failureHost, incumbentVersion, failure)
    const restored =
      incumbentVersion && failure ? await readRestoredWslWhaledRecord(slot, incumbentVersion) : null
    if (restored) {
      // After rollback proof, serve the restored incumbent on this connect too.
      const retried = await admit(restored, 'connect')
      if ('outcome' in retried) {
        return retried
      }
    }
    const deferredUpdate = await wslWhaledDeferredUpdate(slot, deployed, appVersion, {
      version: incumbentVersion,
      census: incumbent?.census
    })
    // Live-terminal deferrals keep the incumbent serving until Update/Force.
    if (
      incumbentVersion &&
      incumbent?.readiness &&
      isWaitingWhaledUpdateDeferral(deployed.code) &&
      // Another client may have activated since census; refuse stale incumbent assumptions.
      (await readWhaledActivationRecord(slot)).active === incumbentVersion
    ) {
      const serving = {
        fullVersion: incumbentVersion,
        readiness: incumbent.readiness
      }
      await pruneSupersededWhaledCandidates(slot, context.serverTarget, deployed.fullVersion)
      return { ...(await readyLaunch(serving)), deferredUpdate }
    }
    const launchBlocked = incumbent?.launchBlocked
    return {
      outcome: 'deferred',
      distro: name,
      ...deferredUpdate,
      ...(launchBlocked ? { launchBlocked } : {})
    }
  }
  clearWhaledUpdateFailedThisLaunch(failureHost)
  options.onStage?.('connecting')
  // A holder, not a let: control flow would not see the probe closure set it.
  const launch: { mode: WslWhaledLaunchMode } = { mode: 'unknown' }
  const probe = async () => {
    const answer = await probeWslActiveWhaled(context, localWhaledDir, deployed.fullVersion, signal)
    probed = { fullVersion: deployed.fullVersion, pid: answer.pid }
    launch.mode = answer.launch
    return answer.readiness
  }
  let notWslHost: WslHostDeferredUpdate | null = null
  let readiness: ServeReadiness
  if (deployed.outcome === 'already-active') {
    // A stopped distro ended the active slot with it; the one-fence deploy already woke it.
    await (woken ? null : wakeAlreadyActiveWhaled(slot))
    // Why once more: on a distro still booting, the whaled the wake saw serving can exit before
    // the probe; that is a stopped slot to start, not a failed connect.
    readiness = await probe().catch(async (error: unknown) => {
      if (!(error instanceof WhaledActiveReadinessError) || error.verdict !== 'exited') {
        throw error
      }
      // A `wsl --shutdown` during a no-boot connect must not be undone by this second wake.
      if (options.requireRunning && !(await options.requireRunning())) {
        throw new WslDistroNotRunningError(name)
      }
      await wakeAlreadyActiveWhaled(slot)
      return probe()
    })
    // Started without the WSL host marker (#43632): restart it as one when no terminal or chat runs.
    if (launch.mode === 'other') {
      const relaunch = await relaunchAsWslHost({
        environmentId: target.id,
        context,
        slot,
        fullVersion: deployed.fullVersion,
        paired: options.pairedOffer ?? null,
        moveRunning: isWslMoveUnderwayOnHost(userDataPath(), name),
        readIncumbent: options.readIncumbent,
        reprobe: async () => ({ readiness: await probe(), launch: launch.mode })
      })
      if (!relaunch.ready) {
        return { outcome: 'deferred', distro: name, ...relaunch.deferredUpdate }
      }
      readiness = relaunch.readiness ?? readiness
      notWslHost = relaunch.deferredUpdate
    }
  } else {
    readiness = await probe()
  }
  await pruneWslWhaledVersionsUntilClean(target.id, {
    slot,
    serverTarget: context.serverTarget,
    activeVersion: deployed.fullVersion,
    readiness
  })
  const ready = await readyLaunch({ fullVersion: deployed.fullVersion, readiness })
  return notWslHost ? { ...ready, deferredUpdate: notWslHost } : ready

  async function readyLaunch(serving: {
    fullVersion: string
    readiness: ServeReadiness
  }): Promise<Extract<WslWhaledLaunch, { outcome: 'ready' }>> {
    // Every ready connect ends here, adopted or already serving included: the host serves.
    endWhaledLaunchBlockStreaksOn(transport)
    // The serving probe already read it; an admission that serves an incumbent did not.
    const pid =
      probed?.fullVersion === serving.fullVersion
        ? probed.pid
        : await readWslWhaledPid(context, serving.fullVersion, signal)
    return {
      outcome: 'ready',
      distro: name,
      distroId: await distroId,
      port: whaledBoundPort(serving.readiness) ?? WHALED_MANAGED_REMOTE_PORT,
      fullVersion: serving.fullVersion,
      pid,
      readiness: serving.readiness,
      ...launchIdentity,
      ...(adoption.outcome === 'adopted'
        ? { adoptedInstance: { version: adoption.version, pid: adoption.pid } }
        : {})
    }
  }
}
