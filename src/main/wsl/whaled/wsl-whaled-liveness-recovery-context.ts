/** What liveness recovery reaches for one supervised distro (see recoverWslWhaled). */
import type { WslWhaledConnection } from './wsl-whaled-connection-types'
import type { WslWhaledConnectionStatus } from './wsl-whaled-connection-status'
import { cancellableWait } from './wsl-whaled-liveness-monitor'
import type { WslWhaledRecoveryContext } from './wsl-whaled-liveness-recovery'
import {
  noteSupervisedLaunchRefusal,
  type Supervised,
  type WslWhaledLivenessDependencies,
  type WslWhaledTimer
} from './wsl-whaled-liveness-state'

export function supervisedRecoveryContext(
  entry: Supervised,
  deps: WslWhaledLivenessDependencies,
  supervisor: {
    now: () => number
    schedule: (delayMs: number, task: () => void) => WslWhaledTimer
    publish: (status: WslWhaledConnectionStatus) => void
    arm: (connection: WslWhaledConnection) => Promise<void>
  }
): WslWhaledRecoveryContext {
  const generation = entry.generation
  // Recovery is never a user act: its reconnect re-checks the distro runs right before spawning.
  const { requireRunning } = deps
  return {
    distro: entry.distro,
    backoff: entry.backoff,
    now: supervisor.now,
    current: () => entry.generation === generation,
    wait: (delayMs) => cancellableWait(entry, supervisor.schedule, delayMs),
    publish: supervisor.publish,
    ensure: (options) =>
      deps.manager.ensure(entry.distro, { ...options, requireRunning }).catch((error: unknown) => {
        noteSupervisedLaunchRefusal(entry, error, generation)
        throw error
      }),
    collectCensus: deps.collectCensus,
    arm: supervisor.arm,
    readRunning: () => deps.readRunning({ distro: entry.distro })
  }
}
