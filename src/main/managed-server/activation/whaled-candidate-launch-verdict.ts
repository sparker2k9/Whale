import { evaluateWhaledActivation, type WhaledActivationVerdict } from './whaled-activation-gate'
import { whaledActivationTransactionRoot } from './whaled-activation-transaction'
import type { WhaledReadinessParse } from '../install/whaled-remote-launch'
import {
  launchWhaledAndAwaitReadiness,
  type WhaledLaunchOwnership,
  type WhaledRemoteExecTarget
} from '../install/whaled-remote-runtime-control'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'

type CandidateLaunchTarget = Parameters<typeof launchWhaledAndAwaitReadiness>[0] &
  WhaledRemoteExecTarget & {
    remoteHome: string
    nodePath: string
    userDataDir: string
    bindHost: string
    port: number
  }

/** Rethrow unconfirmed SSH cleanup: it provides no candidate evidence and must never mean rejection. */
export async function launchAndJudgeWhaledSlot(
  options: CandidateLaunchTarget,
  slot: { remoteInstallDir: string; fullVersion: string; buildHash: string }
): Promise<{
  verdict: WhaledActivationVerdict
  launchError: unknown
  launchOwnership: WhaledLaunchOwnership
  launchSpawnedPid: number | null
}> {
  let parsed: WhaledReadinessParse | null = null
  let launchError: unknown
  let launchOwnership: WhaledLaunchOwnership = 'blocked'
  let launchSpawnedPid: number | null = null
  try {
    const result = await launchWhaledAndAwaitReadiness(
      {
        ...options,
        onLaunchOwnership: (ownership, spawnedPid) => {
          launchOwnership = ownership
          launchSpawnedPid = spawnedPid ?? null
        }
      },
      {
        remoteInstallDir: slot.remoteInstallDir,
        nodePath: options.nodePath,
        fullVersion: slot.fullVersion,
        userDataDir: options.userDataDir,
        bindHost: options.bindHost,
        port: options.port,
        activationRoot: whaledActivationTransactionRoot(options.host, options.remoteHome)
      }
    )
    parsed = result
    if (result.reusedIncumbent === true) {
      launchOwnership = 'reused'
      launchSpawnedPid = null
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    launchError = error
  }
  const verdict = evaluateWhaledActivation(parsed?.state === 'ready' ? parsed.readiness : null, {
    buildHash: slot.buildHash,
    fullVersion: slot.fullVersion
  })
  return { verdict, launchError, launchOwnership, launchSpawnedPid }
}
