// Whaled exit does not prove terminal exit: the terminal daemon can outlive the server.
import {
  endWhaledLaunchBlockStreaksOn,
  type WhaledLaunchBlockedError
} from '../activation/whaled-launch-blocked'
import { WHALED_FENCE_OWNER_FILENAME } from '../activation/whaled-activation-fence-scope'
import type { ServeReadiness } from '../../server/serve-readiness'
import { readWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import { randomUUID } from 'node:crypto'
import {
  whaledActivationFenceExists,
  releaseWhaledActivationFence,
  withWhaledActivationLock
} from '../activation/whaled-activation-lock'
import { whaledLivenessProvenExited } from '../install/whaled-remote-launch'
import { readBoundedWhaledRemoteRecord } from '../install/whaled-remote-record-file'
import { whaledActivationFenceLockDir } from '../activation/whaled-activation-transaction'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'

import { readWhaledActivationTransaction } from '../activation/whaled-activation-transaction-store'
import {
  WHALED_RECOVERY_UNVERIFIABLE_CODE,
  recoverInterruptedWhaledActivation
} from '../activation/whaled-activation-recovery'
import {
  ensureWhaledSlotServing,
  whaledSlotDir,
  resolveWhaledSlotIdentity,
  slotLiveness,
  type WhaledSlotOptions
} from '../activation/whaled-recovery-slot'

type WhaledManagedWake =
  | { outcome: 'serving' | 'not-activated' | 'unverifiable' }
  /** A recovery launch that failed is still a failed run. */
  | { outcome: 'fenced'; launchFailure?: Error }
  | { outcome: 'started'; readiness: ServeReadiness }
  | {
      outcome: 'recovery-refused'
      reason: string
      launchFailure?: Error
      launchBlocked?: WhaledLaunchBlockedError
    }

/** Proven stopped, but the caller's gate refused a new launch; only gated wakes can see it. */
type WhaledManagedGatedWake = WhaledManagedWake | { outcome: 'launch-refused' }

/** Start only proven-stopped active slots; leave live or unverifiable processes alone. */
export function wakeStoppedManagedWhaled(
  options: WhaledSlotOptions,
  onStarting?: () => void
): Promise<WhaledManagedWake>
/** `mayLaunch` is checked under the fence, at the launch decision itself. */
export function wakeStoppedManagedWhaled(
  options: WhaledSlotOptions,
  onStarting: (() => void) | undefined,
  mayLaunch: () => boolean
): Promise<WhaledManagedGatedWake>
export function wakeStoppedManagedWhaled(
  options: WhaledSlotOptions,
  onStarting: () => void = () => {},
  mayLaunch: () => boolean = () => true
): Promise<WhaledManagedGatedWake> {
  return serializedWake(options, (host) => wakeAfterPrior(options, host, onStarting, mayLaunch))
}

/**
 * WSL's same-version connect: one fence both confirms `expectActive` is still the active slot
 * and starts it if proven stopped. 'replan' means another version is active now; 'fenced' that
 * the fence was busy. Either way the caller takes the full deploy and wake.
 */
export function wakeExpectedWhaledUnderOneFence(
  options: WhaledSlotOptions,
  expectActive: string
): Promise<WhaledManagedWake | { outcome: 'replan' }> {
  return serializedWake(options, async (host) => {
    // An earlier wake's dropped fence is reclaimed only by the full wake, which knows its token.
    if (interruptedWakes.has(host)) {
      return { outcome: 'fenced' }
    }
    // Record ownership before acquisition, as the wake does: a dropped reply leaves a fence only it can reclaim.
    const token = randomUUID()
    interruptedWakes.set(host, token)
    const result = await withWhaledActivationLock(
      options,
      async (): Promise<WhaledManagedWake | { outcome: 'replan' }> => {
        if ((await readWhaledActivationRecord(options)).active !== expectActive) {
          return { outcome: 'replan' }
        }
        const liveness = await slotLiveness(options, whaledSlotDir(options, expectActive))
        if (!whaledLivenessProvenExited(liveness)) {
          return { outcome: liveness === 'LIVE' ? 'serving' : 'unverifiable' }
        }
        const identity = await resolveWhaledSlotIdentity(options, expectActive)
        return { outcome: 'started', readiness: await ensureWhaledSlotServing(options, identity) }
      },
      (): WhaledManagedWake => ({ outcome: 'fenced' }),
      token
    )
    if (interruptedWakes.get(host) === token) {
      interruptedWakes.delete(host)
    }
    return result
  })
}

/**
 * A slot this wake started and saw ready. 'serving' is only a LIVE PID, which doesn't prove the
 * server answers; callers that then probe it end the streak themselves.
 */
function isStartedWake(result: unknown): boolean {
  return (
    typeof result === 'object' &&
    result !== null &&
    'outcome' in result &&
    result.outcome === 'started'
  )
}

function serializedWake<T>(
  options: WhaledSlotOptions,
  run: (host: string) => Promise<T>
): Promise<T> {
  const host = wakeHostKey(options)
  // Serialize per host before remote work so reconnect cannot race an earlier wake's unexplained fence.
  const prior = runningWakes.get(host)
  const wake = (async (): Promise<T> => {
    await prior?.catch(() => {})
    const result = await run(host)
    if (isStartedWake(result)) {
      endWhaledLaunchBlockStreaksOn(options.conn)
    }
    return result
  })()
  runningWakes.set(host, wake)
  void wake
    .catch(() => {})
    .finally(() => {
      if (runningWakes.get(host) === wake) {
        runningWakes.delete(host)
      }
    })
  return wake
}

async function wakeAfterPrior(
  options: WhaledSlotOptions,
  host: string,
  onStarting: () => void,
  mayLaunch: () => boolean
): Promise<WhaledManagedGatedWake> {
  const before = await readWhaledActivationRecord(options)
  if (!before.active) {
    return { outcome: 'not-activated' }
  }
  const liveness = await slotLiveness(options, whaledSlotDir(options, before.active))
  if (!whaledLivenessProvenExited(liveness)) {
    await forgetSettledInterruptedWake(options, host, liveness === 'LIVE')
    return { outcome: liveness === 'LIVE' ? 'serving' : 'unverifiable' }
  }
  if (!(await whaledActivationFenceExists(options))) {
    interruptedWakes.delete(host)
  } else if (!(await releaseOwnInterruptedWakeFence(options, host))) {
    // Recovery can relaunch the slot, so a refused launch skips it too.
    if (!mayLaunch()) {
      return { outcome: 'launch-refused' }
    }
    const recovered = await recoverAbandonedFence(options, onStarting)
    if (recovered) {
      return recovered
    }
  }
  // Record ownership before acquisition: dropped replies can leave fences only this token can reclaim.
  const token = randomUUID()
  interruptedWakes.set(host, token)
  const result = await withWhaledActivationLock(
    options,
    async (): Promise<WhaledManagedGatedWake> => {
      // Other clients may change the active slot; reread under the fence.
      const active = (await readWhaledActivationRecord(options)).active
      if (!active) {
        return { outcome: 'not-activated' }
      }
      if (!mayLaunch()) {
        return { outcome: 'launch-refused' }
      }
      const identity = await resolveWhaledSlotIdentity(options, active)
      onStarting()
      return { outcome: 'started', readiness: await ensureWhaledSlotServing(options, identity) }
    },
    (): WhaledManagedWake => ({ outcome: 'fenced' }),
    token
  )
  if (interruptedWakes.get(host) === token) {
    interruptedWakes.delete(host)
  }
  return result
}

/** Recover abandoned journals under stale, previous-boot or proven-exited fences; busy runs retain ownership. */
async function recoverAbandonedFence(
  options: WhaledSlotOptions,
  onStarting: () => void
): Promise<WhaledManagedWake | null> {
  const recovery = await recoverInterruptedWhaledActivation(options)
  switch (recovery.outcome) {
    case 'none':
      return null
    case 'pending':
      return { outcome: 'fenced' }
    case 'refused': {
      // A failed launch inside recovery is still a failed run.
      const failure = recovery.launchFailure ? { launchFailure: recovery.launchFailure } : {}
      // Retry unverifiable recovery at the next fence check, as with a busy owner.
      return recovery.code === WHALED_RECOVERY_UNVERIFIABLE_CODE
        ? { outcome: 'fenced', ...failure }
        : {
            outcome: 'recovery-refused',
            reason: recovery.reason,
            ...failure,
            ...(recovery.launchBlocked ? { launchBlocked: recovery.launchBlocked } : {})
          }
    }
    case 'recovered':
      if (!recovery.readiness) {
        return { outcome: 'not-activated' }
      }
      onStarting()
      return { outcome: 'started', readiness: recovery.readiness }
  }
}

const runningWakes = new Map<string, Promise<unknown>>()

const interruptedWakes = new Map<string, string>()

function wakeOwnerPath(options: WhaledSlotOptions): string {
  return joinRemotePath(
    options.host,
    whaledActivationFenceLockDir(options.host, options.remoteHome),
    WHALED_FENCE_OWNER_FILENAME
  )
}

function wakeHostKey(options: WhaledSlotOptions): string {
  return `${options.conn.getTarget().id}\0${options.remoteHome}`
}

/**
 * A serving slot skips the fence branch that clears an interrupted wake's token, which would
 * keep the one-fence wake off until restart. Forget it once its fence is gone or another owner's;
 * an unanswered probe proves neither, so the token stays. A fence still ours whose dropped launch
 * did start the slot (proven LIVE, no journal) is released, or deploys would wait for it to age out.
 */
async function forgetSettledInterruptedWake(
  options: WhaledSlotOptions,
  host: string,
  slotLive: boolean
): Promise<void> {
  const token = interruptedWakes.get(host)
  if (!token) {
    return
  }
  try {
    const owner = (await whaledActivationFenceExists(options))
      ? await readBoundedWhaledRemoteRecord(options, wakeOwnerPath(options), 64)
      : null
    const ours = owner?.state === 'present' && owner.raw.trim() === token
    if (ours && slotLive && !(await readWhaledActivationTransaction(options))) {
      // The release command re-proves the owner token on the host before removing anything.
      await releaseWhaledActivationFence(options, token)
    } else if (ours || owner?.state === 'absent') {
      return
    }
    if (interruptedWakes.get(host) === token) {
      interruptedWakes.delete(host)
    }
  } catch {
    // Unverifiable: keep the token for the next wake.
  }
}

/** Reclaim only this client's journal-free interrupted fence after proving slot exit. */
async function releaseOwnInterruptedWakeFence(
  options: WhaledSlotOptions,
  host: string
): Promise<boolean> {
  const token = interruptedWakes.get(host)
  if (!token || (await readWhaledActivationTransaction(options))) {
    return false
  }
  // A new owner may not have written its token yet; absence cannot prove this fence ours.
  const owner = await readBoundedWhaledRemoteRecord(options, wakeOwnerPath(options), 64)
  if (owner.state !== 'present' || owner.raw.trim() !== token) {
    interruptedWakes.delete(host)
    return false
  }
  await releaseWhaledActivationFence(options, token)
  interruptedWakes.delete(host)
  return true
}
